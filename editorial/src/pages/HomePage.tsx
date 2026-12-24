import { Link } from 'react-router-dom';

import {
  editorsNote,
  featureStories,
  getRemainingServices,
  getService,
  issue,
  readMinutes,
  resources,
  services,
  site,
} from '../content';
import { usePageMeta } from '../lib/seo';
import { ArrowUpRight, ArrowRight } from '../components/Icons';
import { Reveal } from '../components/Reveal';
import { SectionHead } from '../components/SectionHead';
import { StatusPill } from '../components/StatusPill';
import { ClosingFeature } from '../components/ClosingFeature';

const home = site.homepage;

export default function HomePage() {
  usePageMeta({
    title: home.seo.title,
    description: home.seo.description,
    path: '/',
  });

  const remainingServices = getRemainingServices();
  const leadStory = resources[0];

  return (
    <>
      <article className="cover surface-dark" aria-labelledby="cover-title">
        <div className="container cover__grid">
          <div className="cover__story">
            <div className="cover__kicker-row">
              <p className="kicker kicker--light">Cover story</p>
              <p className="cover__folio">
                {issue.label} <span aria-hidden="true">/</span> {issue.year}
              </p>
            </div>
            <h1 id="cover-title" className="cover__title">
              Your brand deserves to be <span className="cover__accent">seen.</span>
            </h1>
            <p className="cover__deck">
              We bring strategy, creativity and digital expertise together to help brands build meaningful
              connections and grow.
            </p>
            <div className="button-row cover__actions">
              <Link to="/contact" className="btn btn--paper btn--large">
                Start a project <ArrowUpRight />
              </Link>
              <a href="#editors-note" className="btn btn--ghost-light btn--large">
                Read the editor&apos;s note <ArrowRight />
              </a>
            </div>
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
          </div>

          <aside className="cover-card" aria-label="Brandzy issue one cover">
            <div className="cover-card__top">
              <img src="/brand/brandzy-logo-symbol.png" alt="" width="512" height="512" />
              <span>
                {issue.journal}
                <br />
                {issue.label} / {issue.year}
              </span>
            </div>
            <p className="cover-card__over">The cover story</p>
            <p className="cover-card__word" aria-hidden="true">
              SEEN.
            </p>
            <p className="cover-card__title">Building brands that deserve to be noticed.</p>
            <div className="cover-card__contents">
              {home.hero.panel.items.map((item) => (
                <div key={item.num}>
                  <span>{item.num}</span>
                  <strong>{item.title}</strong>
                  <small>{item.text}</small>
                </div>
              ))}
            </div>
            <p className="cover-card__caption">{home.hero.panel.caption}</p>
          </aside>
        </div>

        <div className="cover__ticker">
          <div className="container cover__ticker-inner">
            {home.capabilityStrip.map((capability) => (
              <span key={capability}>{capability}</span>
            ))}
          </div>
        </div>
      </article>

      <section className="section section--paper editors-note" id="editors-note" aria-labelledby="editors-note-title">
        <div className="container editors-note__grid">
          <aside className="editors-note__aside">
            <p className="kicker">{editorsNote.kicker}</p>
            <p className="editors-note__number" aria-hidden="true">
              01
            </p>
            <p className="editors-note__signature">{editorsNote.signature}</p>
            <p className="editors-note__meta">Page 02 / The Studio Journal</p>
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

          <div className="index-grid">
            {services.map((service) => (
              <Link key={service.slug} to={`/services/${service.slug}`} className="index-row">
                <span className="index-row__num">{service.num}</span>
                <span className="index-row__body">
                  <span className="index-row__title">{service.title}</span>
                  <span className="index-row__summary">{service.summary}</span>
                </span>
                <StatusPill status={service.status} label={service.statusLabel} />
                <ArrowUpRight className="index-row__arrow" />
              </Link>
            ))}
          </div>
          <p className="index-legend">{home.servicesOverview.statusLegend}</p>
        </div>
      </section>

      <section className="section section--paper behind" id="behind-the-work" aria-labelledby="behind-title">
        <div className="container behind__grid">
          <div className="behind__intro">
            <p className="kicker">Behind the work</p>
            <h2 id="behind-title">{home.process.title}</h2>
            <p className="behind__deck">
              The process is deliberately simple. It keeps the work connected to the business problem and makes
              progress visible at every stage.
            </p>
            <aside className="behind__quote">
              <p className="kicker kicker--on-maroon">The studio rule</p>
              <blockquote>Strategy first. Craft throughout. Honest at every step.</blockquote>
              <Link to="/about" className="text-link text-link--light">
                How we work <ArrowUpRight />
              </Link>
            </aside>
          </div>

          <ol className="process-list">
            {home.process.steps.map((step) => (
              <li key={step.num} className="process-step">
                <span className="process-step__num">{step.num}</span>
                <div>
                  <h3>{step.title}</h3>
                  <p>{step.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="section section--dark features" aria-labelledby="features-title">
        <div className="container">
          <SectionHead
            kicker="Featured stories"
            title="Four ways into the work."
            deck="Deep dives from the service book. Each one begins with a real business problem, not a list of deliverables."
            id="features-title"
          />

          <div className="feature-grid">
            {featureStories.map((story) => {
              const service = getService(story.slug);
              if (!service) return null;
              return (
                <article key={story.slug} className={`feature-card feature-card--${story.tone}`}>
                  <span className="feature-card__number" aria-hidden="true">
                    {service.num}
                  </span>
                  <div className="feature-card__top">
                    <p className="feature-card__label">{story.label}</p>
                    <StatusPill status={service.status} label={service.statusLabel} />
                  </div>
                  <h3>
                    <Link to={`/services/${service.slug}`}>{story.displayTitle}</Link>
                  </h3>
                  <p className="feature-card__summary">{service.summary}</p>
                  <div className="feature-card__bottom">
                    <span>{service.title}</span>
                    <Link to={`/services/${service.slug}`} className="text-link" aria-label={`Read about ${service.title}`}>
                      Read the service <ArrowUpRight />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>

          {remainingServices.length > 0 && (
            <div className="feature-more">
              <p className="kicker kicker--light">Also in this issue</p>
              <div className="feature-more__links">
                {remainingServices.map((service) => (
                  <Link key={service.slug} to={`/services/${service.slug}`}>
                    <span>{service.num}</span>
                    {service.title}
                    <ArrowUpRight />
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="section section--paper journal-home" aria-labelledby="journal-title">
        <div className="container">
          <SectionHead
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
              <article className="journal-lead">
                <Link to={`/resources/${leadStory.slug}`} className="journal-lead__visual" aria-label={leadStory.title}>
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

              <div className="journal-list">
                {resources.slice(1).map((resource, index) => (
                  <article key={resource.slug} className="journal-list__item">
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
              </div>
            </div>
          )}
        </div>
      </section>

      <ClosingFeature />
    </>
  );
}
