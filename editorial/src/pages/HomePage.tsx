import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { Link } from 'react-router-dom';

import { getResourceArt, readMinutes, resources, services, site } from '../content';
import { usePageMeta } from '../lib/seo';
import { ArrowUpRight } from '../components/Icons';
import { ContactGrid } from '../components/ContactGrid';
import { EditorialArt } from '../components/EditorialArt';
import { EcosystemOrbit } from '../components/EcosystemOrbit';
import { EnquiryForm } from '../components/EnquiryForm';
import { HeroCollage, PerspectiveCollage, type WorkVariant } from '../components/HomeArt';
import { MagazineCover } from '../components/MagazineCover';
import { MagazineViewer } from '../components/MagazineViewer';
import { HeroWordmark } from '../components/HeroWordmark';
import { Magnetic } from '../components/Magnetic';
import { ServiceGlyph } from '../components/ServiceGlyph';

const home = site.homepage;

const BAND_STYLES: Record<string, { bg: string; ink: string; accent: string }> = {
  'seo': { bg: '#2ab625', ink: '#111111', accent: '#fdc503' },
  'analytics-reporting': { bg: '#009bf9', ink: '#111111', accent: '#0062f5' },
  'content-marketing': { bg: '#fd7303', ink: '#111111', accent: '#f92514' },
  'branding-creative-design': { bg: '#fdc503', ink: '#111111', accent: '#0062f5' },
  'website-design-development': { bg: '#f92514', ink: '#111111', accent: '#fdc503' },
  'social-media-marketing': { bg: '#f92514', ink: '#111111', accent: '#0062f5' },
  'performance-marketing': { bg: '#0062f5', ink: '#f8f6ed', accent: '#fdc503' },
  'affiliate-marketing': { bg: '#0062f5', ink: '#f8f6ed', accent: '#2ab625' },
  'video-marketing': { bg: '#2ab625', ink: '#111111', accent: '#0062f5' },
  'email-marketing': { bg: '#fdc503', ink: '#111111', accent: '#fd7303' },
  'search-engine-marketing': { bg: '#fdc503', ink: '#111111', accent: '#0062f5' },
  'influencer-marketing': { bg: '#f92514', ink: '#111111', accent: '#fdc503' },
};

const WORK_CONCEPTS: {
  id: string;
  num: string;
  title: string;
  tag: string;
  variant: WorkVariant;
  copy: string;
  size: string;
}[] = [
  {
    id: 'aether-audio',
    num: '01',
    title: 'AETHER AUDIO — Brand Launch',
    tag: 'Identity & Strategy',
    variant: 'aether',
    copy: 'A headphone launch concept: product-led art direction, a bold poster system and one campaign idea across every channel.',
    size: 'lead',
  },
  {
    id: 'nexus-labs',
    num: '02',
    title: 'NEXUS LABS — Growth Scale',
    tag: 'Performance & Analytics',
    variant: 'nexus',
    copy: 'A growth-stage concept: sharp positioning, modular content and a measurement plan built for steady iteration.',
    size: 'side',
  },
  {
    id: 'kinetic',
    num: '03',
    title: 'KINETIC — Integrated Launch',
    tag: 'Integrated Campaign',
    variant: 'kinetic',
    copy: 'An urban mobility launch concept: film, social, search and out-of-home moving as one loud idea.',
    size: 'wide',
  },
];

const METHOD = [
  { num: '01', title: 'Discover', text: 'We listen, review the business and find what is working now.' },
  { num: '02', title: 'Strategy', text: 'We agree goals, audience, budget and how progress is measured.' },
  { num: '03', title: 'Creative', text: 'We design the idea, identity, content and campaigns.' },
  { num: '04', title: 'Launch', text: 'We publish, connect and check every channel that matters.' },
];

const WHY_POINTS = [
  { num: '01', title: 'Strategy before execution', text: 'Goals, audience and priorities are agreed before anything is produced.' },
  { num: '02', title: 'Creative with a purpose', text: 'Design and copy explain, persuade and work inside your brand system.' },
  { num: '03', title: 'Honest measurement', text: 'We track what matters and report it in plain language, with no inflated claims.' },
  { num: '04', title: 'One joined-up team', text: 'Strategy, creative, content, web and growth pull in the same direction.' },
];

/**
 * One IntersectionObserver adds `.is-visible` to each [data-reveal] element
 * once it enters the viewport. CSS does the rest with opacity and translate,
 * so no animation loops run off-screen. Reduced motion reveals everything
 * immediately.
 */
function useHomeReveal(rootRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const items = Array.from(root.querySelectorAll<HTMLElement>('[data-reveal]'));
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || typeof IntersectionObserver === 'undefined') {
      items.forEach((item) => item.classList.add('is-visible'));
      return undefined;
    }
    const show = (item: HTMLElement) => {
      if (item.classList.contains('is-visible')) return;
      item.classList.add('is-visible');
      observer.unobserve(item);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) show(entry.target as HTMLElement);
        });
      },
      { rootMargin: '0px 0px -4% 0px', threshold: 0.01 },
    );
    items.forEach((item) => observer.observe(item));

    // Scroll fallback: reveals anything that enters or passes the viewport even
    // when a fast programmatic jump skips an observer frame.
    const onScroll = () => {
      const limit = window.innerHeight * 0.96;
      items.forEach((item) => {
        if (item.classList.contains('is-visible')) return;
        if (item.getBoundingClientRect().top < limit) show(item);
      });
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [rootRef]);
}

/**
 * Subtle pointer parallax for the hero and yellow perspective collages.
 * Writes --px/--py (-1..1) on the section; CSS applies them to the layered
 * artwork with transform-style translate, so layout never moves. Fine
 * pointers and full-motion visitors only.
 */
function usePointerParallax(rootRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return undefined;

    const zones = Array.from(root.querySelectorAll<HTMLElement>('.hm-hero, .hm-perspective'));
    const cleanups = zones.map((zone) => {
      let frame = 0;
      let nextX = 0;
      let nextY = 0;
      const apply = () => {
        frame = 0;
        zone.style.setProperty('--px', nextX.toFixed(3));
        zone.style.setProperty('--py', nextY.toFixed(3));
      };
      const onMove = (event: PointerEvent) => {
        if (event.pointerType !== 'mouse') return;
        const rect = zone.getBoundingClientRect();
        nextX = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width - 0.5) * 2));
        nextY = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height - 0.5) * 2));
        if (!frame) frame = window.requestAnimationFrame(apply);
      };
      const onLeave = () => {
        nextX = 0;
        nextY = 0;
        if (!frame) frame = window.requestAnimationFrame(apply);
      };
      zone.addEventListener('pointermove', onMove);
      zone.addEventListener('pointerleave', onLeave);
      return () => {
        zone.removeEventListener('pointermove', onMove);
        zone.removeEventListener('pointerleave', onLeave);
        if (frame) window.cancelAnimationFrame(frame);
        zone.style.removeProperty('--px');
        zone.style.removeProperty('--py');
      };
    });
    return () => cleanups.forEach((cleanup) => cleanup());
  }, [rootRef]);
}

function useHeroScroll(rootRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const hero = root.querySelector<HTMLElement>('.hm-hero');
    if (!hero) return undefined;
    // Inside an auto-height iframe there is no internal scroll; show the
    // settled hero instead of a pinned stage.
    if (window.parent !== window) {
      hero.style.setProperty('--hp', '1');
      return () => hero.style.removeProperty('--hp');
    }
    // Update synchronously on scroll so the progress always follows the
    // viewport, even when requestAnimationFrame is throttled in background
    // tabs or embedded preview panels.
    const update = () => {
      const rect = hero.getBoundingClientRect();
      const vh = window.innerHeight;
      const pinnedDistance = rect.height - vh;
      const total = pinnedDistance > 40 ? pinnedDistance : Math.max(1, rect.height * 0.65);
      const heroOffset = rect.top + window.scrollY;
      const scrolled = Math.max(0, window.scrollY - heroOffset);
      const p = Math.max(0, Math.min(1, scrolled / total));
      hero.style.setProperty('--hp', p.toFixed(4));
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update, { passive: true });
    document.addEventListener('visibilitychange', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      document.removeEventListener('visibilitychange', update);
      hero.style.removeProperty('--hp');
    };
  }, [rootRef]);
}

export default function HomePage() {
  usePageMeta({
    title: home.seo.title,
    description: home.seo.description,
    path: '/',
  });

  const rootRef = useRef<HTMLDivElement>(null);
  const [openMagazineId, setOpenMagazineId] = useState<string | null>(null);
  useHomeReveal(rootRef);
  usePointerParallax(rootRef);
  useHeroScroll(rootRef);

  const totalServices = services.length;
  const totalSpecialisms = services.reduce((sum, service) => sum + service.typeCount, 0);
  const journalStories = resources.slice(0, 3);

  // Magazine page-turn tilt for work cards: pointer position sets --turn/--tilt.
  const handleCardMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType !== 'mouse') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = event.currentTarget;
    const rect = el.getBoundingClientRect();
    const x = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width - 0.5) * 2));
    const y = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height - 0.5) * 2));
    el.style.setProperty('--turn', x.toFixed(3));
    el.style.setProperty('--tilt', y.toFixed(3));
  };
  const handleCardLeave = (event: ReactPointerEvent<HTMLElement>) => {
    const el = event.currentTarget;
    el.style.setProperty('--turn', '0');
    el.style.setProperty('--tilt', '0');
  };

  return (
    <div className="home-v3" ref={rootRef}>
      {/* ── 1. HERO ─────────────────────────────────────────────────────── */}
      <section className="hm-hero" id="hero" aria-labelledby="hm-hero-title">
        <span className="hm-hero__shape hm-hero__shape--ring" aria-hidden="true" />
        <span className="hm-hero__shape hm-hero__shape--burst" aria-hidden="true" />
        <span className="hm-hero__shape hm-hero__shape--dots" aria-hidden="true" />
        <span className="hm-hero__shape hm-hero__shape--tile" aria-hidden="true" />
        <div className="hm-wrap hm-hero__inner">
          <p className="hm-hero__hex" aria-hidden="true">
            #0062F5
          </p>
          <HeroWordmark />

          <div className="hm-hero__grid">
            <div className="hm-hero__copy">
              <h1 id="hm-hero-title" className="hm-hero__title">
                <span className="hm-line" style={{ ['--in' as string]: '0.22' }}>
                  <span style={{ ['--line-delay' as string]: '110ms' }}>Your brand deserves</span>
                </span>{' '}
                <span className="hm-line" style={{ ['--in' as string]: '0.29' }}>
                  <span style={{ ['--line-delay' as string]: '190ms' }}>
                    more than{' '}
                    <span className="hm-hero__hl" style={{ ['--line-delay' as string]: '270ms' }}>
                      attention.
                    </span>
                  </span>
                </span>
              </h1>
              {/* Scroll-driven yellow emphasis stage: the word ATTENTION
                  swells in under the headline, draws its swoosh, then hands
                  over to the settled sentence and supporting copy. */}
              <span className="hm-hero__shout" aria-hidden="true">
                <span className="hm-hero__shout-word">ATTENTION</span>
                <svg className="hm-hero__shout-line" viewBox="0 0 480 56" fill="none" aria-hidden="true">
                  <path
                    className="hm-hero__shout-glow"
                    pathLength="1"
                    d="M8 36 C 104 12, 216 16, 306 27 C 368 34, 428 28, 474 18"
                  />
                  <path
                    className="hm-hero__shout-stroke"
                    pathLength="1"
                    d="M8 36 C 104 12, 216 16, 306 27 C 368 34, 428 28, 474 18"
                  />
                  <path
                    className="hm-hero__shout-stroke hm-hero__shout-stroke--thin"
                    pathLength="1"
                    d="M150 42 C 232 33, 332 35, 432 29"
                  />
                  <circle className="hm-hero__shout-dot" cx="452" cy="43" r="3" />
                  <circle className="hm-hero__shout-dot" cx="66" cy="46" r="2" />
                  <circle className="hm-hero__shout-dot" cx="120" cy="48" r="1.6" />
                </svg>
              </span>
              <p className="hm-hero__deck">
                Strategy, creativity and digital marketing for brands ready to grow.
              </p>
              <div className="hm-hero__actions">
                <Magnetic className="hm-magnet">
                  <Link to={home.hero.primaryCta.href} className="hm-btn hm-btn--light">
                    {home.hero.primaryCta.label} <ArrowUpRight />
                  </Link>
                </Magnetic>
                <Magnetic className="hm-magnet">
                  <Link to={home.hero.secondaryCta.href} className="hm-btn hm-btn--yellow">
                    {home.hero.secondaryCta.label} <ArrowUpRight />
                  </Link>
                </Magnetic>
              </div>
              <div className="hm-hero__meta">
                <span>BRANDZY / 2026</span>
                <span>Creative studio / marketing that moves</span>
              </div>
            </div>

            <div className="hm-hero__art">
              <HeroCollage />
            </div>
          </div>
        </div>
      </section>

      {/* ── 2. PERSPECTIVE ──────────────────────────────────────────────── */}
      <section className="hm-perspective" id="perspective" aria-labelledby="hm-perspective-title">
        <div className="hm-wrap hm-perspective__grid">
          <div className="hm-perspective__copy">
            <p className="hm-kicker hm-kicker--ink" data-reveal>
              <span>01</span> / Perspective
            </p>
            <h2
              id="hm-perspective-title"
              className="hm-display"
              data-reveal
              style={{ ['--reveal-delay' as string]: '80ms' }}
            >
              We build cultural momentum.
            </h2>
            <p className="hm-lead" data-reveal style={{ ['--reveal-delay' as string]: '160ms' }}>
              Brandzy is an experimental digital studio. We combine strategy, creativity and data-driven
              marketing to build brands people notice, understand and remember.
            </p>
            <p className="hm-body" data-reveal style={{ ['--reveal-delay' as string]: '220ms' }}>
              Every engagement joins the dots between positioning, identity, content, web and growth.
              One team, one plan, one clear voice across every channel.
            </p>
            <dl className="hm-stats" data-reveal style={{ ['--reveal-delay' as string]: '280ms' }}>
              <div>
                <dt>Services</dt>
                <dd>
                  <strong>{totalServices}</strong>
                  <span>Under one studio roof</span>
                </dd>
              </div>
              <div>
                <dt>Specialisms</dt>
                <dd>
                  <strong>{totalSpecialisms}</strong>
                  <span>One joined-up plan</span>
                </dd>
              </div>
            </dl>
            <p className="hm-stats__note" data-reveal style={{ ['--reveal-delay' as string]: '320ms' }}>
              Studio catalogue facts. Not client performance claims.
            </p>
          </div>
          <figure className="hm-perspective__art" data-reveal style={{ ['--reveal-delay' as string]: '140ms' }}>
            <PerspectiveCollage />
          </figure>
        </div>
      </section>

      {/* ── 3. ECOSYSTEM ────────────────────────────────────────────────── */}
      <section className="hm-eco-section" id="ecosystem" aria-labelledby="hm-eco-title">
        <div className="hm-wrap">
          <div className="hm-sec-head">
            <p className="hm-kicker hm-kicker--ink" data-reveal>
              <span>02</span> / Ecosystem
            </p>
            <h2
              id="hm-eco-title"
              className="hm-display"
              data-reveal
              style={{ ['--reveal-delay' as string]: '80ms' }}
            >
              Interactive marketing ecosystem
            </h2>
            <p className="hm-lead hm-sec-head__deck" data-reveal style={{ ['--reveal-delay' as string]: '150ms' }}>
              Eight connected capabilities in one interactive installation. Choose a module to light its paths.
            </p>
          </div>
          <EcosystemOrbit />
        </div>
      </section>

      {/* ── 4. SERVICES ─────────────────────────────────────────────────── */}
      <section className="hm-services" id="services" aria-labelledby="hm-services-title">
        <div className="hm-wrap">
          <div className="hm-sec-head">
            <p className="hm-kicker hm-kicker--ink" data-reveal>
              <span>03</span> / Services
            </p>
            <h2
              id="hm-services-title"
              className="hm-display"
              data-reveal
              style={{ ['--reveal-delay' as string]: '80ms' }}
            >
              Twelve services. One loud studio.
            </h2>
            <p className="hm-lead hm-sec-head__deck" data-reveal style={{ ['--reveal-delay' as string]: '150ms' }}>
              Start with one service or join several. Each one is built to connect with the others.
            </p>
          </div>

          <div className="hm-bands">
            {services.map((service, index) => {
              const band = BAND_STYLES[service.id] || { bg: '#fdc503', ink: '#111111', accent: '#0062f5' };
              return (
                <Link
                  key={service.id}
                  to={service.route}
                  className="hm-band"
                  data-service={service.id}
                  data-reveal
                  style={{
                    ['--band' as string]: band.bg,
                    ['--band-ink' as string]: band.ink,
                    ['--band-accent' as string]: band.accent,
                    ['--art-rot' as string]: `${[-6, 5, -4, 6, 4, -5, 5, -6, 4, -4, 6, -5][index]}deg`,
                    ['--reveal-delay' as string]: `${Math.min(index, 5) * 45}ms`,
                  }}
                >
                  <span className="hm-band__watermark" aria-hidden="true">
                    {service.num}
                  </span>
                  <div className="hm-band__body">
                    <div className="hm-band__top">
                      <span className="hm-band__num">{service.num}</span>
                      <span className="hm-band__status">{service.statusLabel}</span>
                    </div>
                    <h3 className="hm-band__title">{service.name}</h3>
                    <p className="hm-band__text">{service.summary}</p>
                    <div className="hm-band__more">
                      <ul className="hm-band__tags">
                        {service.taxonomy.categories.slice(0, 3).map((category) => (
                          <li key={category.id}>{category.name}</li>
                        ))}
                      </ul>
                      <span className="hm-band__link">
                        Explore service <ArrowUpRight />
                      </span>
                    </div>
                  </div>
                  <div className="hm-band__art" aria-hidden="true">
                    <EditorialArt
                      variant={service.artVariant}
                      sizes="(max-width: 700px) 42vw, (max-width: 1100px) 30vw, 260px"
                    />
                    <span className="hm-band__sticker">
                      <ServiceGlyph id={service.id} />
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── 5. FEATURED WORK ────────────────────────────────────────────── */}
      <section className="hm-work" id="featured-work" aria-labelledby="hm-work-title">
        <div className="hm-wrap">
          <div className="hm-sec-head hm-sec-head--row">
            <div>
              <p className="hm-kicker hm-kicker--ink" data-reveal>
                <span>04</span> / Featured work
              </p>
              <h2
                id="hm-work-title"
                className="hm-display"
                data-reveal
                style={{ ['--reveal-delay' as string]: '80ms' }}
              >
                Campaign concepts
              </h2>
            </div>
            <p className="hm-sec-head__aside" data-reveal style={{ ['--reveal-delay' as string]: '150ms' }}>
              Conceptual studies only. These are not client projects and carry no performance claims.
            </p>
          </div>

          <div className="hm-work__grid">
            {WORK_CONCEPTS.map((work, index) => (
              <article
                key={work.id}
                className={`hm-work-card hm-work-card--${work.size}`}
                data-reveal
                style={{ ['--reveal-delay' as string]: `${index * 110}ms` }}
                onPointerMove={handleCardMove}
                onPointerLeave={handleCardLeave}
              >
                <div
                  className="hm-work-card__visual"
                  data-variant={work.variant}
                  onClick={() => setOpenMagazineId(work.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setOpenMagazineId(work.id);
                    }
                  }}
                  aria-label={`Open ${work.title} magazine`}
                >
                  <MagazineCover variant={work.variant} num={work.num} title={work.title} tag={work.tag} />
                  <span className="hm-work-card__turn" aria-hidden="true" />
                  <span className="hm-work-card__badge">Conceptual study</span>
                  <span className="hm-work-card__num" aria-hidden="true">
                    {work.num}
                  </span>
                </div>
                <div className="hm-work-card__body">
                  <p className="hm-work-card__tag">{work.tag}</p>
                  <h3>{work.title}</h3>
                  <p>{work.copy}</p>
                  <div className="hm-work-card__foot">
                    <span className="hm-work-card__note">Illustrative concept. Not a client project or result.</span>
                    <Link to="/our-work" className="hm-text-link">
                      Our work standard <ArrowUpRight />
                    </Link>
                  </div>
                </div>
              </article>
            ))}
          </div>
          <div className="hm-work__more" data-reveal style={{ ['--reveal-delay' as string]: '160ms' }}>
            <Link to="/our-work" className="hm-btn hm-btn--ink">
              View all work <ArrowUpRight />
            </Link>
          </div>
        </div>
      </section>

      {/* ── 6. METHODOLOGY ──────────────────────────────────────────────── */}
      <section className="hm-method" id="process" aria-labelledby="hm-method-title">
        <div className="hm-wrap">
          <div className="hm-sec-head">
            <p className="hm-kicker hm-kicker--ink" data-reveal>
              <span>05</span> / Method
            </p>
            <h2
              id="hm-method-title"
              className="hm-display"
              data-reveal
              style={{ ['--reveal-delay' as string]: '80ms' }}
            >
              From first question to launch
            </h2>
          </div>
          <ol className="hm-method__track">
            {METHOD.map((step, index) => (
              <li
                key={step.num}
                className="hm-method__step"
                data-step={index + 1}
                data-reveal
                style={{ ['--reveal-delay' as string]: `${index * 110}ms` }}
              >
                <div className="hm-method__head">
                  <span className="hm-method__num" aria-hidden="true">
                    {step.num}
                  </span>
                  {index < METHOD.length - 1 && (
                    <span className="hm-method__arrow" aria-hidden="true">
                      <ArrowUpRight />
                    </span>
                  )}
                </div>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </li>
            ))}
            <span className="hm-method__line" aria-hidden="true">
              <i />
            </span>
          </ol>
        </div>
      </section>

      {/* ── 7. WHY BRANDZY + JOURNAL ────────────────────────────────────── */}
      <section className="hm-split" id="why-brandzy" aria-label="Why Brandzy and The Journal">
        <div className="hm-split__why">
          <div className="hm-split__inner">
            <p className="hm-kicker hm-kicker--ink" data-reveal>
              <span>06</span> / Why Brandzy
            </p>
            <h2 className="hm-display" data-reveal style={{ ['--reveal-delay' as string]: '80ms' }}>
              Why Brandzy
            </h2>
            <ul className="hm-why__list">
              {WHY_POINTS.map((point, index) => (
                <li
                  key={point.num}
                  data-reveal
                  style={{ ['--reveal-delay' as string]: `${120 + index * 80}ms` }}
                >
                  <span className="hm-why__num" aria-hidden="true">
                    {point.num}
                  </span>
                  <div>
                    <h3>{point.title}</h3>
                    <p>{point.text}</p>
                  </div>
                </li>
              ))}
            </ul>
            <Link
              to="/about"
              className="hm-btn hm-btn--ink"
              data-reveal
              style={{ ['--reveal-delay' as string]: '420ms' }}
            >
              More about the studio <ArrowUpRight />
            </Link>
          </div>
        </div>

        <div className="hm-split__journal" id="journal">
          <div className="hm-split__inner">
            <p className="hm-kicker hm-kicker--ink" data-reveal>
              <span>07</span> / The Journal
            </p>
            <h2 className="hm-display" data-reveal style={{ ['--reveal-delay' as string]: '80ms' }}>
              The Journal
            </h2>
            <p className="hm-split__journal-deck" data-reveal style={{ ['--reveal-delay' as string]: '140ms' }}>
              Practical notes on search, branding and marketing strategy.
            </p>
            <div className="hm-journal__list">
              {journalStories.map((story, index) => {
                const art = getResourceArt(story);
                return (
                  <article
                    key={story.slug}
                    className="hm-journal-card"
                    data-reveal
                    style={{ ['--reveal-delay' as string]: `${180 + index * 90}ms` }}
                  >
                    <Link to={`/resources/${story.slug}`} className="hm-journal-card__visual" tabIndex={-1} aria-hidden="true">
                      <EditorialArt
                        variant={art.variant}
                        sizes="(max-width: 700px) 92vw, (max-width: 1100px) 40vw, 220px"
                      />
                    </Link>
                    <div className="hm-journal-card__body">
                      <p className="hm-journal-card__meta">
                        {String(index + 1).padStart(2, '0')} / {story.category} / {readMinutes(story)} min read
                      </p>
                      <h3>
                        <Link to={`/resources/${story.slug}`}>{story.title}</Link>
                      </h3>
                      <span className="hm-journal-card__arrow" aria-hidden="true">
                        <ArrowUpRight />
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>
            <Link
              to="/resources"
              className="hm-btn hm-btn--ink"
              data-reveal
              style={{ ['--reveal-delay' as string]: '460ms' }}
            >
              Read all journal notes <ArrowUpRight />
            </Link>
          </div>
        </div>
      </section>

      {/* ── 8. CONTACT ──────────────────────────────────────────────────── */}
      <section className="hm-contact" id="contact" aria-labelledby="hm-contact-title">
        <span className="hm-contact__shape hm-contact__shape--star" aria-hidden="true" />
        <span className="hm-contact__shape hm-contact__shape--ring" aria-hidden="true" />
        <div className="hm-wrap">
          <div className="hm-contact__top" data-reveal>
            <div className="hm-contact__intro">
              <p className="hm-kicker hm-kicker--ink">
                <span>08</span> / Contact
              </p>
              <h2 id="hm-contact-title" className="hm-contact__title">
                <span className="hm-contact__line">
                  <span style={{ ['--line-delay' as string]: '120ms' }}>Let&apos;s make</span>
                </span>{' '}
                <span className="hm-contact__line">
                  <span style={{ ['--line-delay' as string]: '240ms' }}>noise.</span>
                </span>
              </h2>
              <p className="hm-contact__deck" data-reveal style={{ ['--reveal-delay' as string]: '160ms' }}>
                Ready to build something unforgettable? Tell us where you are headed and we will map the next move.
              </p>
              <div className="hm-contact__cta" data-reveal style={{ ['--reveal-delay' as string]: '220ms' }}>
                <Magnetic>
                  <Link to="/contact" className="hm-btn hm-btn--white hm-btn--xl">
                    Get in touch <ArrowUpRight />
                  </Link>
                </Magnetic>
                <p className="hm-contact__form-note">Prefer email? Use the form or open the full project desk.</p>
              </div>
            </div>
            <div className="hm-contact__form" data-reveal style={{ ['--reveal-delay' as string]: '200ms' }}>
              <EnquiryForm formId="home-enquiry" source="homepage_contact" />
            </div>
          </div>
          <div className="hm-contact__ticker" aria-hidden="true">
            <div className="hm-contact__ticker-track">
              <span>Let&apos;s make noise</span><i>✦</i><span>Strategy</span><i>✦</i><span>Branding</span><i>✦</i>
              <span>Content</span><i>✦</i><span>Web</span><i>✦</i><span>Search</span><i>✦</i>
              <span>Analytics</span><i>✦</i><span>Performance</span><i>✦</i><span>Growth</span><i>✦</i>
              <span>Let&apos;s make noise</span><i>✦</i><span>Strategy</span><i>✦</i><span>Branding</span><i>✦</i>
              <span>Content</span><i>✦</i><span>Web</span><i>✦</i><span>Search</span><i>✦</i>
              <span>Analytics</span><i>✦</i><span>Performance</span><i>✦</i><span>Growth</span><i>✦</i>
            </div>
          </div>
          <div className="hm-contact__details" data-reveal style={{ ['--reveal-delay' as string]: '120ms' }}>
            <p className="hm-contact__details-label">Verified studio contact</p>
            <ContactGrid variant="closing" />
          </div>
        </div>
      </section>
      <MagazineViewer magazineId={openMagazineId} onClose={() => setOpenMagazineId(null)} />
    </div>
  );
}
