import { Link } from 'react-router-dom';

import { getResourceArt, readMinutes, resources, services, site } from '../content';
import { usePageMeta } from '../lib/seo';
import { ArrowUpRight } from '../components/Icons';
import { ContactGrid } from '../components/ContactGrid';
import { EditorialArt } from '../components/EditorialArt';
import { EcosystemOrbit } from '../components/EcosystemOrbit';
import { HeroCollage, PerspectiveCollage, WorkArtwork, type WorkVariant } from '../components/HomeArt';
import { Magnetic } from '../components/Magnetic';

const home = site.homepage;

const BAND_STYLES: Record<string, { bg: string; ink: string; accent: string }> = {
  seo: { bg: '#2ab625', ink: '#111111', accent: '#111111' },
  'analytics-reporting': { bg: '#009bf9', ink: '#111111', accent: '#0062f5' },
  'content-marketing': { bg: '#fd7303', ink: '#111111', accent: '#f92514' },
  'branding-creative-design': { bg: '#fdc503', ink: '#111111', accent: '#0062f5' },
  'website-design-development': { bg: '#f92514', ink: '#111111', accent: '#fdc503' },
  'social-media-marketing': { bg: '#009bf9', ink: '#111111', accent: '#f92514' },
  'performance-marketing': { bg: '#009bf9', ink: '#111111', accent: '#2ab625' },
  'affiliate-marketing': { bg: '#009bf9', ink: '#111111', accent: '#2ab625' },
  'video-marketing': { bg: '#2ab625', ink: '#111111', accent: '#0062f5' },
  'email-marketing': { bg: '#fdc503', ink: '#111111', accent: '#fd7303' },
  'search-engine-marketing': { bg: '#fd7303', ink: '#111111', accent: '#0062f5' },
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

export default function HomePage() {
  usePageMeta({
    title: home.seo.title,
    description: home.seo.description,
    path: '/',
  });

  const totalServices = services.length;
  const totalSpecialisms = services.reduce((sum, service) => sum + service.typeCount, 0);
  const journalStories = resources.slice(0, 3);

  return (
    <div className="home-v3">
      {/* ── 1. HERO ─────────────────────────────────────────────────────── */}
      <section className="hm-hero" id="hero" aria-labelledby="hm-hero-title">
        <div className="hm-wrap hm-hero__inner">
          <div className="hm-hero__word" aria-hidden="true">
            <span>BRANDZY</span>
          </div>

          <div className="hm-hero__grid">
            <div className="hm-hero__copy">
              <h1 id="hm-hero-title" className="hm-hero__title">
                Your brand deserves <span className="hm-hero__hl">more than attention.</span>
              </h1>
              <p className="hm-hero__deck">
                Strategy, creativity and digital marketing for brands ready to grow.
              </p>
              <div className="hm-hero__actions">
                <Magnetic className="hm-magnet">
                  <Link to={home.hero.primaryCta.href} className="hm-btn hm-btn--light">
                    Explore our services <ArrowUpRight />
                  </Link>
                </Magnetic>
                <Magnetic className="hm-magnet">
                  <Link to={home.hero.secondaryCta.href} className="hm-btn hm-btn--yellow">
                    Start a conversation <ArrowUpRight />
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
            <p className="hm-kicker hm-kicker--ink">
              <span>01</span> / Perspective
            </p>
            <h2 id="hm-perspective-title" className="hm-display">
              We build cultural momentum.
            </h2>
            <p className="hm-lead">
              Brandzy is an experimental digital studio. We combine strategy, creativity and data-driven
              marketing to build brands people notice, understand and remember.
            </p>
            <p className="hm-body">
              Every engagement joins the dots between positioning, identity, content, web and growth.
              One team, one plan, one clear voice across every channel.
            </p>
            <dl className="hm-stats">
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
            <p className="hm-stats__note">Studio catalogue facts. Not client performance claims.</p>
          </div>
          <figure className="hm-perspective__art">
            <PerspectiveCollage />
          </figure>
        </div>
      </section>

      {/* ── 3. ECOSYSTEM ────────────────────────────────────────────────── */}
      <section className="hm-eco-section" id="ecosystem" aria-labelledby="hm-eco-title">
        <div className="hm-wrap">
          <div className="hm-sec-head">
            <p className="hm-kicker hm-kicker--ink">
              <span>02</span> / Ecosystem
            </p>
            <h2 id="hm-eco-title" className="hm-display">
              Interactive marketing ecosystem
            </h2>
            <p className="hm-lead hm-sec-head__deck">
              Eight connected capabilities. Pick a node to see how it links to the rest of the system.
            </p>
          </div>
          <EcosystemOrbit />
        </div>
      </section>

      {/* ── 4. SERVICES ─────────────────────────────────────────────────── */}
      <section className="hm-services" id="services" aria-labelledby="hm-services-title">
        <div className="hm-wrap">
          <div className="hm-sec-head">
            <p className="hm-kicker hm-kicker--ink">
              <span>03</span> / Services
            </p>
            <h2 id="hm-services-title" className="hm-display">
              Twelve services. One loud studio.
            </h2>
            <p className="hm-lead hm-sec-head__deck">
              Start with one service or join several. Each one is built to connect with the others.
            </p>
          </div>

          <div className="hm-bands">
            {services.map((service) => {
              const band = BAND_STYLES[service.id] || { bg: '#fdc503', ink: '#111111', accent: '#0062f5' };
              return (
                <Link
                  key={service.id}
                  to={service.route}
                  className="hm-band"
                  data-service={service.id}
                  style={{
                    ['--band' as string]: band.bg,
                    ['--band-ink' as string]: band.ink,
                    ['--band-accent' as string]: band.accent,
                  }}
                >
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
              <p className="hm-kicker hm-kicker--ink">
                <span>04</span> / Featured work
              </p>
              <h2 id="hm-work-title" className="hm-display">
                Campaign concepts
              </h2>
            </div>
            <p className="hm-sec-head__aside">
              Conceptual studies only. These are not client projects and carry no performance claims.
            </p>
          </div>

          <div className="hm-work__grid">
            {WORK_CONCEPTS.map((work) => (
              <article key={work.id} className={`hm-work-card hm-work-card--${work.size}`}>
                <div className="hm-work-card__visual">
                  <WorkArtwork variant={work.variant} />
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
        </div>
      </section>

      {/* ── 6. METHODOLOGY ──────────────────────────────────────────────── */}
      <section className="hm-method" id="process" aria-labelledby="hm-method-title">
        <div className="hm-wrap">
          <div className="hm-sec-head">
            <p className="hm-kicker hm-kicker--ink">
              <span>05</span> / Method
            </p>
            <h2 id="hm-method-title" className="hm-display">
              From first question to launch
            </h2>
          </div>
          <ol className="hm-method__track">
            {METHOD.map((step, index) => (
              <li key={step.num} className="hm-method__step" data-step={index + 1}>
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
            <p className="hm-kicker hm-kicker--ink">
              <span>06</span> / Why Brandzy
            </p>
            <h2 className="hm-display">Why Brandzy</h2>
            <ul className="hm-why__list">
              {WHY_POINTS.map((point) => (
                <li key={point.num}>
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
            <Link to="/about" className="hm-btn hm-btn--ink">
              More about the studio <ArrowUpRight />
            </Link>
          </div>
        </div>

        <div className="hm-split__journal" id="journal">
          <div className="hm-split__inner">
            <p className="hm-kicker hm-kicker--light">
              <span>07</span> / The Journal
            </p>
            <h2 className="hm-display hm-display--light">The Journal</h2>
            <p className="hm-split__journal-deck">
              Practical notes on search, branding and marketing strategy.
            </p>
            <div className="hm-journal__list">
              {journalStories.map((story, index) => {
                const art = getResourceArt(story);
                return (
                  <article key={story.slug} className="hm-journal-card">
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
                    </div>
                  </article>
                );
              })}
            </div>
            <Link to="/resources" className="hm-text-link hm-text-link--light">
              Read all journal notes <ArrowUpRight />
            </Link>
          </div>
        </div>
      </section>

      {/* ── 8. CONTACT ──────────────────────────────────────────────────── */}
      <section className="hm-contact" id="contact" aria-labelledby="hm-contact-title">
        <div className="hm-wrap">
          <div className="hm-contact__top">
            <div>
              <p className="hm-kicker hm-kicker--ink">
                <span>08</span> / Contact
              </p>
              <h2 id="hm-contact-title" className="hm-contact__title">
                Let&apos;s make noise.
              </h2>
              <p className="hm-contact__deck">Ready to build something unforgettable?</p>
            </div>
            <Magnetic>
              <Link to="/contact" className="hm-btn hm-btn--white hm-btn--xl">
                Get in touch <ArrowUpRight />
              </Link>
            </Magnetic>
          </div>
          <div className="hm-contact__details">
            <p className="hm-contact__details-label">Verified studio contact</p>
            <ContactGrid variant="closing" />
          </div>
        </div>
      </section>
    </div>
  );
}
