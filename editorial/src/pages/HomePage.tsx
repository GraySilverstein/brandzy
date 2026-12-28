import { Link } from 'react-router-dom';

import {
  editorsNote,
  featureStories,
  getRemainingServices,
  getResourceArt,
  getService,
  issue,
  readMinutes,
  resources,
  services,
  site,
} from '../content';
import { usePageMeta } from '../lib/seo';
import { usePointerGlow } from '../lib/pointerGlow';
import { ArrowUpRight, ArrowRight } from '../components/Icons';
import { Reveal } from '../components/Reveal';
import { RevealGroup, staggerItemStyle } from '../components/RevealGroup';
import { SectionHead } from '../components/SectionHead';
import { StatusPill } from '../components/StatusPill';
import { ClosingFeature } from '../components/ClosingFeature';
import { ContourLines } from '../components/ContourLines';
import { EditorialArt } from '../components/EditorialArt';

const home = site.homepage;

const featureLayout = ['lead', 'tall', 'wide', 'wide'] as const;

export default function HomePage() {
  const coverRef = usePointerGlow<HTMLElement>();

  usePageMeta({
    title: home.seo.title,
    description: home.seo.description,
    path: '/',
  });

  const remainingServices = getRemainingServices();
  const capabilityStrip = services.slice(0, 6).map((service) => service.name);
  const leadStory = resources[0];

  return (
    <>
      <article ref={coverRef} className="cover surface-dark" aria-labelledby="cover-title">
        <ContourLines className="cover__contours" prism />
        <div className="container">
          <div className="cover__mastline">
            <p className="kicker">Cover story</p>
            <p className="cover__folio">
              {issue.label} <span aria-hidden="true">/</span> {issue.year}{' '}
              <span aria-hidden="true">/</span> {issue.title}
            </p>
          </div>

          <div className="cover__grid">
            <div className="cover__story">
              <p className="cover__dateline">
                {issue.journal} <span aria-hidden="true">— No. {issue.number}</span>
              </p>
              <h1 id="cover-title" className="cover__title">
                Your brand deserves to be <span className="cover__accent">seen.</span>
              </h1>
              <p className="cover__deck">
                We bring strategy, creativity and digital expertise together to help brands build meaningful
                connections and grow.
              </p>
              <div className="button-row cover__actions">
                <Link to="/contact" className="btn btn--blue btn--large">
                  Start a project <ArrowUpRight />
                </Link>
                <a href="#editors-note" className="btn btn--ghost-light btn--large">
                  Read the editor&apos;s note <ArrowRight />
                </a>
              </div>
            </div>

            <figure className="cover-plate">
              <div className="cover-plate__frame">
                <EditorialArt variant="cover" priority sizes="(max-width: 900px) 92vw, 480px" />
                <span className="cover-plate__issue" aria-hidden="true">
                  01
                </span>
                <span className="cover-plate__word" aria-hidden="true">
                  SEEN.
                </span>
              </div>
              <figcaption className="cover-plate__caption">
                <span>Cover study / 01</span>
                <span>Contour study in Brandzy blue. Built from lines, not noise.</span>
              </figcaption>
            </figure>
          </div>

          <div className="cover__lower">
            <dl className="cover__facts">
              <div>
                <dt>Studio</dt>
                <dd>Strategy, creative and digital delivery.</dd>
              </div>
              <div>
                <dt>Approach</dt>
                <dd>Clear goals. Honest measurement. Good craft.</dd>
              </div>
            </dl>

            <div className="cover__contents" aria-label="In this issue">
              <p className="kicker kicker--light">In this issue</p>
              <div className="cover__contents-grid">
                {home.hero.panel.items.map((item) => (
                  <div key={item.num} className="cover__contents-item">
                    <span>{item.num}</span>
                    <strong>{item.title}</strong>
                    <small>{item.text}</small>
                  </div>
                ))}
              </div>
              <p className="cover__caption">{home.hero.panel.caption}</p>
            </div>
          </div>
        </div>

        <div className="cover__ticker">
          <div className="container cover__ticker-inner">
            {capabilityStrip.map((capability) => (
              <span key={capability}>{capability}</span>
            ))}
          </div>
        </div>
      </article>

      <section
        className="section section--paper editors-note"
        id="editors-note"
        aria-labelledby="editors-note-title"
      >
        <div className="container editors-note__grid">
          <aside className="editors-note__aside">
            <span className="folio-number" aria-hidden="true">
              01
            </span>
            <p className="kicker">{editorsNote.kicker}</p>
            <p className="editors-note__signature">{editorsNote.signature}</p>
            <p className="editors-note__meta">Page 02 / {issue.journal}</p>
          </aside>
          <Reveal className="editors-note__content">
            <h2 id="editors-note-title">{editorsNote.title}</h2>
            {editorsNote.paragraphs.map((paragraph, index) => (
              <p key={paragraph} className={index === 0 ? 'editors-note__first' : undefined}>
                {paragraph}
              </p>
            ))}
            <div className="editors-note__footer">
              <Link to="/about" className="text-link">
                Meet the studio <ArrowUpRight />
              </Link>
              <span>Building Brands / Issue 01</span>
            </div>
          </Reveal>
        </div>
      </section>

      <section className="section section--dark index-section" id="the-index" aria-labelledby="index-title">
        <div className="container">
          <SectionHead
            folio="02"
            kicker="The Index"
            title="Twelve services. One joined-up studio."
            deck={home.servicesOverview.body}
            id="index-title"
            action={
              <Link to="/services" className="text-link text-link--light">
                View the full catalogue <ArrowUpRight />
              </Link>
            }
          />

          <RevealGroup className="index-grid" stagger={38}>
            {services.map((service, index) => (
              <Link
                key={service.id}
                to={service.route}
                className="index-row"
                data-accent={service.accent}
                style={staggerItemStyle(index)}
              >
                <span className="index-row__num">{service.num}</span>
                <span className="index-row__body">
                  <span className="index-row__title">{service.name}</span>
                  <span className="index-row__summary">{service.summary}</span>
                  <span className="index-row__types">
                    {service.categoryCount} categories · {service.typeCount} types
                  </span>
                </span>
                <StatusPill status={service.status} label={service.statusLabel} />
                <ArrowUpRight className="index-row__arrow" />
              </Link>
            ))}
          </RevealGroup>
          <p className="index-legend">{home.servicesOverview.statusLegend}</p>
        </div>
      </section>

      <section className="section section--raised behind" id="behind-the-work" aria-labelledby="behind-title">
        <div className="container">
          <SectionHead
            folio="03"
            kicker="Behind the work"
            title={home.process.title}
            deck="The process is deliberately simple. It keeps the work connected to the business problem and makes progress visible at every stage."
            id="behind-title"
          />

          <div className="behind__layout">
            <figure className="behind__figure">
              <div className="behind__visual">
                <EditorialArt variant="process" sizes="(max-width: 900px) 92vw, 640px" />
              </div>
              <figcaption>
                <span>Studio file / 03</span>
                <span>One room. Strategy, design and measurement on the same page.</span>
              </figcaption>
            </figure>

            <div className="behind__content">
              <RevealGroup as="ol" className="process-list" stagger={50}>
                {home.process.steps.map((step, index) => (
                  <li key={step.num} className="process-step" style={staggerItemStyle(index)}>
                    <span className="process-step__num" aria-hidden="true">
                      {step.num}
                    </span>
                    <div>
                      <h3>{step.title}</h3>
                      <p>{step.text}</p>
                    </div>
                  </li>
                ))}
              </RevealGroup>

              <Reveal className="behind__quote">
                <p className="kicker kicker--light">The studio rule</p>
                <blockquote>Strategy first. Craft throughout. Honest at every step.</blockquote>
                <Link to="/about" className="text-link">
                  How we work <ArrowUpRight />
                </Link>
              </Reveal>
            </div>
          </div>
        </div>
      </section>

      <section className="section section--dark features" aria-labelledby="features-title">
        <div className="container">
          <SectionHead
            folio="04"
            kicker="Featured stories"
            title="Four ways into the work."
            deck="Feature files from the service book. Each one begins with a real business problem, not a list of deliverables."
            id="features-title"
          />

          <RevealGroup className="feature-layout" stagger={70}>
            {featureStories.map((story, index) => {
              const service = getService(story.slug);
              if (!service) return null;
              return (
                <article
                  key={service.id}
                  className={`feature-story feature-story--${featureLayout[index] || 'wide'}`}
                  data-accent={service.accent}
                  style={staggerItemStyle(index)}
                >
                  <div className="feature-story__visual">
                    <EditorialArt
                      variant={service.artVariant}
                      sizes="(max-width: 700px) 92vw, (max-width: 1100px) 46vw, 420px"
                    />
                    <span className="feature-story__num" aria-hidden="true">
                      {service.num}
                    </span>
                    <p className="feature-story__label">{story.label}</p>
                  </div>
                  <div className="feature-story__body">
                    <div className="feature-story__top">
                      <StatusPill status={service.status} label={service.statusLabel} />
                      <span>{service.name}</span>
                    </div>
                    <h3>
                      <Link to={service.route}>{story.displayTitle}</Link>
                    </h3>
                    <p className="feature-story__summary">{service.summary}</p>
                    <div className="feature-story__bottom">
                      <Link
                        to={service.route}
                        className="text-link"
                        aria-label={`Read about ${service.name}`}
                      >
                        Read the service <ArrowUpRight />
                      </Link>
                    </div>
                  </div>
                </article>
              );
            })}
          </RevealGroup>

          <Reveal className="features__note">
            <p className="kicker kicker--light">A note on the files</p>
            <p>
              These are service features, not client case studies. Client work is published only with permission
              and verified outcomes. The first case studies are in preparation.
            </p>
            <Link to="/our-work" className="text-link text-link--light">
              See the work standard <ArrowUpRight />
            </Link>
          </Reveal>

          {remainingServices.length > 0 && (
            <div className="feature-more">
              <p className="kicker kicker--light">Also in this issue</p>
              <RevealGroup className="feature-more__links" stagger={35}>
                {remainingServices.map((service, index) => (
                  <Link
                    key={service.id}
                    to={service.route}
                    data-accent={service.accent}
                    style={staggerItemStyle(index)}
                  >
                    <span>{service.num}</span>
                    {service.name}
                    <ArrowUpRight />
                  </Link>
                ))}
              </RevealGroup>
            </div>
          )}
        </div>
      </section>

      <section className="section section--raised journal-home" aria-labelledby="journal-title">
        <div className="container">
          <SectionHead
            folio="05"
            kicker="The Journal"
            title="Practical notes from the studio."
            deck={site.pages.resources.intro}
            id="journal-title"
            action={
              <Link to="/resources" className="text-link">
                Read all notes <ArrowUpRight />
              </Link>
            }
          />

          {leadStory && (
            <div className="journal-home__grid">
              <Reveal className="journal-lead">
                <article>
                <Link
                  to={`/resources/${leadStory.slug}`}
                  className="journal-lead__visual"
                  aria-label={leadStory.title}
                  data-accent={getResourceArt(leadStory).accent}
                >
                  <EditorialArt
                    variant={getResourceArt(leadStory).variant}
                    sizes="(max-width: 900px) 92vw, 520px"
                  />
                  <span className="journal-lead__brand">The Journal</span>
                  <span className="journal-lead__category">{leadStory.category}</span>
                  <span className="journal-lead__index" aria-hidden="true">
                    01
                  </span>
                  <span className="journal-lead__arrow" aria-hidden="true">
                    <ArrowUpRight />
                  </span>
                </Link>
                <div className="journal-lead__body">
                  <p className="kicker">Lead story</p>
                  <h3>
                    <Link to={`/resources/${leadStory.slug}`}>{leadStory.title}</Link>
                  </h3>
                  <p>{leadStory.excerpt}</p>
                  <p className="journal-meta">
                    {readMinutes(leadStory)} min read <span aria-hidden="true">·</span> {leadStory.category}
                  </p>
                </div>
                </article>
              </Reveal>

              <RevealGroup className="journal-list" stagger={55}>
                {resources.slice(1).map((resource, index) => (
                  <article key={resource.slug} className="journal-list__item" style={staggerItemStyle(index)}>
                    <p className="journal-list__index">{String(index + 2).padStart(2, '0')}</p>
                    <div>
                      <p className="kicker">{resource.category}</p>
                      <h3>
                        <Link to={`/resources/${resource.slug}`}>{resource.title}</Link>
                      </h3>
                      <p>{resource.excerpt}</p>
                      <div className="journal-list__footer">
                        <span>{readMinutes(resource)} min read</span>
                        <Link to={`/resources/${resource.slug}`} className="text-link">
                          Read the note <ArrowUpRight />
                        </Link>
                      </div>
                    </div>
                  </article>
                ))}
              </RevealGroup>
            </div>
          )}
        </div>
      </section>

      <ClosingFeature />
    </>
  );
}
