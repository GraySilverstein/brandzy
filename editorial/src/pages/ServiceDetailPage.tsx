import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import {
  getRelatedServices,
  getService,
  getServiceGroupLabel,
  services,
  site,
} from '../content';
import { usePageMeta } from '../lib/seo';
import { usePointerGlow } from '../lib/pointerGlow';
import { ArrowRight, ArrowUpRight } from '../components/Icons';
import { ContourLines } from '../components/ContourLines';
import { EditorialArt } from '../components/EditorialArt';
import { EnquiryForm } from '../components/EnquiryForm';
import { Reveal } from '../components/Reveal';
import { RevealGroup, staggerItemStyle } from '../components/RevealGroup';
import { StatusPill } from '../components/StatusPill';
import NotFoundPage from './NotFoundPage';

const whatNext = site.pages.contact.whatNext;
const CATEGORY_PALETTE = ['blue', 'cyan', 'green', 'yellow', 'orange', 'red'] as const;

function availabilityNote(status: 'available' | 'key_pending' | 'planned'): string {
  if (status === 'available') {
    return 'Available now. Every type listed below is delivered as part of this service.';
  }
  if (status === 'key_pending') {
    return 'Ready · Key Pending. Every type below can be planned and scoped while platform access is completed.';
  }
  return 'Planned. Every type below is not yet delivered. Early scoping enquiries are welcome.';
}

export default function ServiceDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const service = getService(slug);
  const heroRef = usePointerGlow<HTMLElement>();
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(() => new Set());
  const [openTypeIds, setOpenTypeIds] = useState<Set<string>>(() => new Set());

  usePageMeta({
    title: service ? service.seoTitle : 'Service not found — Brandzy',
    description: service
      ? service.seoDescription
      : 'The requested service page could not be found.',
    path: `/services/${slug || ''}`,
    noindex: !service,
  });

  if (!service) {
    return <NotFoundPage />;
  }

  const related = getRelatedServices(service);
  const referenceMappings = service.taxonomy.referenceMappings || [];

  const toggleCategory = (id: string) => {
    setCollapsedCategories((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleType = (id: string) => {
    setOpenTypeIds((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  return (
    <>
      <section
        ref={heroRef}
        className="service-hero surface-dark"
        aria-labelledby="service-title"
        data-accent={service.accent}
      >
        <ContourLines className="service-hero__contours" prism />
        <div className="container">
          <nav className="breadcrumb" aria-label="Breadcrumb">
            <Link to="/services">Services</Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{service.name}</span>
          </nav>

          <div className="service-hero__grid">
            <div className="service-hero__main">
              <p className="kicker kicker--light">
                Service {service.num} <span aria-hidden="true">·</span> {getServiceGroupLabel(service.group)}
              </p>
              <h1 id="service-title">{service.name}</h1>
              <p className="service-hero__deck">{service.summary}</p>
              <div className="service-hero__actions">
                <a href="#enquiry" className="btn btn--paper btn--large">
                  {service.ctaLabel} <ArrowRight />
                </a>
                <StatusPill status={service.status} label={service.statusLabel} />
                <span className="service-hero__count">
                  {service.typeCount} types in {service.categoryCount} categories
                </span>
              </div>
            </div>

            <aside className="service-hero__card" aria-label={`${service.name} at a glance`}>
              <div className="service-hero__art">
                <EditorialArt
                  variant={service.artVariant}
                  priority
                  sizes="(max-width: 900px) 92vw, 480px"
                />
                <span className="service-hero__art-label">Service file {service.num}</span>
              </div>
              <div className="service-hero__card-top">
                <span className="service-hero__big-num" aria-hidden="true">
                  {service.num}
                </span>
                <span className="kicker kicker--light">At a glance</span>
              </div>
              <dl>
                <div>
                  <dt>Status</dt>
                  <dd>{service.statusLabel}</dd>
                </div>
                <div>
                  <dt>Service group</dt>
                  <dd>{getServiceGroupLabel(service.group)}</dd>
                </div>
                <div>
                  <dt>Service types</dt>
                  <dd>
                    {service.typeCount} in {service.categoryCount} categories
                  </dd>
                </div>
                <div>
                  <dt>Short name</dt>
                  <dd>{service.shortName}</dd>
                </div>
              </dl>
              <p>{service.summary}</p>
            </aside>
          </div>
        </div>
      </section>

      <section className="section section--raised service-body service-body--intro" aria-label={`${service.name} details`}>
        <div className="container service-layout">
          <div className="service-content">
            <Reveal className="service-section">
              <p className="kicker">01 / The work</p>
              <h2>What it is</h2>
              <p className="service-section__lead">{service.whatItIs}</p>
            </Reveal>

            <Reveal className="service-section">
              <p className="kicker">02 / Fit</p>
              <h2>Who it is for</h2>
              <ul className="editorial-list">
                {service.whoItIsFor.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </Reveal>

            <Reveal className="service-section">
              <p className="kicker">03 / The problem</p>
              <h2>Problems addressed</h2>
              <ul className="editorial-list editorial-list--cross">
                {service.problems.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </Reveal>
          </div>

          <aside className="service-aside">
            <div className="service-aside__sticky">
              <div className="service-aside__card">
                <p className="kicker">At a glance</p>
                <StatusPill status={service.status} label={service.statusLabel} />
                <dl>
                  <div>
                    <dt>Service</dt>
                    <dd>{service.name}</dd>
                  </div>
                  <div>
                    <dt>Group</dt>
                    <dd>{getServiceGroupLabel(service.group)}</dd>
                  </div>
                  <div>
                    <dt>Types</dt>
                    <dd>
                      {service.typeCount} in {service.categoryCount} categories
                    </dd>
                  </div>
                  <div>
                    <dt>Next step</dt>
                    <dd>{service.ctaLabel}</dd>
                  </div>
                </dl>
                <a href="#enquiry" className="btn btn--ink">
                  {service.ctaLabel} <ArrowUpRight />
                </a>
              </div>
              <Link to="/services" className="text-link service-aside__back">
                All 12 services <ArrowUpRight />
              </Link>
            </div>
          </aside>
        </div>
      </section>

      <section
        className="section section--paper service-taxonomy-section"
        id="types"
        aria-labelledby="service-types-title"
        data-accent={service.accent}
      >
        <div className="container">
          <div className="service-taxonomy__head">
            <div>
              <p className="kicker">04 / Sub-services and types</p>
              <h2 id="service-types-title">Explore the {service.name} service.</h2>
            </div>
            <p className="service-taxonomy__deck">
              All categories, sub-services and types are shown below. Open any entry for its offering details, or
              open its page for the full description.
            </p>
          </div>

          <div className={`taxonomy-availability taxonomy-availability--${service.status}`} role="note">
            <StatusPill status={service.status} label={service.statusLabel} />
            <p>{availabilityNote(service.status)}</p>
            <p className="taxonomy-availability__count">
              {service.categoryCount} categories · {service.typeCount} sub-services &amp; types · every type inherits{' '}
              {service.statusLabel}.
            </p>
          </div>

          {referenceMappings.length > 0 && (
            <div className="taxonomy-mappings">
              <p className="taxonomy-mappings__label">
                Listed on the reference chart and delivered as dedicated Brandzy services
              </p>
              <ul>
                {referenceMappings.map((mapping) => {
                  const mapped = services.find((entry) => entry.id === mapping.serviceId);
                  if (!mapped) return null;
                  return (
                    <li key={mapping.referenceName}>
                      <Link to={mapped.route} data-accent={mapped.accent}>
                        <span className="taxonomy-mappings__num">{mapping.serviceNum}</span>
                        <span className="taxonomy-mappings__name">{mapping.referenceName}</span>
                        <span className="taxonomy-mappings__meta">{mapped.statusLabel} · dedicated service</span>
                        <ArrowUpRight />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <div className="service-taxonomy__layout">
            <aside className="taxonomy-ledger" aria-label={`${service.name} categories`}>
              <div className="taxonomy-ledger__stamp" aria-hidden="true">
                <span>{service.num}</span>
                <small>{service.typeCount} types</small>
              </div>
              <ol className="taxonomy-ledger__list">
                {service.taxonomy.categories.map((group, index) => (
                  <li key={group.id}>
                    <a href={`#category-${group.id}`} data-accent={service.accent}>
                      <span>{String(index + 1).padStart(2, '0')}</span>
                      {group.name}
                      <em>{group.types.length}</em>
                    </a>
                  </li>
                ))}
              </ol>
              <div className="taxonomy-ledger__visual">
                <EditorialArt variant={service.artVariant} sizes="(max-width: 900px) 60vw, 260px" />
                <span>Service file {service.num} / Taxonomy</span>
              </div>
            </aside>

            <div className="taxonomy-groups">
              {service.taxonomy.categories.map((group, groupIndex) => {
                const categoryOpen = !collapsedCategories.has(group.id);
                const categoryPalette = CATEGORY_PALETTE[groupIndex % CATEGORY_PALETTE.length];
                return (
                  <article
                    key={group.id}
                    id={`category-${group.id}`}
                    className={`taxonomy-group palette-${categoryPalette}${categoryOpen ? ' is-open' : ' is-collapsed'}`}
                    data-accent={service.accent}
                  >
                    <h3 className="taxonomy-group__heading">
                      <button
                        type="button"
                        className="taxonomy-group__trigger"
                        aria-expanded={categoryOpen}
                        aria-controls={`category-panel-${group.id}`}
                        onClick={() => toggleCategory(group.id)}
                      >
                        <span className={`taxonomy-group__index palette-${categoryPalette}`}>
                          {String(groupIndex + 1).padStart(2, '0')}
                        </span>
                        <span className="taxonomy-group__title">
                          <span>{group.name}</span>
                          <small>{group.types.length} types</small>
                        </span>
                        <span className="taxonomy-group__state" aria-hidden="true">
                          {categoryOpen ? 'Hide' : 'Show'}
                        </span>
                        <span className="taxonomy-group__mark" aria-hidden="true">
                          {categoryOpen ? '−' : '+'}
                        </span>
                      </button>
                    </h3>

                    {categoryOpen && (
                      <div id={`category-panel-${group.id}`} className="taxonomy-group__panel">
                        <p className="taxonomy-group__summary">{group.summary}</p>
                        <div
                          className={`taxonomy-type-list${group.types.length >= 6 ? ' taxonomy-type-list--grid' : ''}`}
                        >
                          {group.types.map((item, typeIndex) => {
                            const typeOpen = openTypeIds.has(item.id);
                            const typePalette =
                              CATEGORY_PALETTE[(groupIndex + typeIndex) % CATEGORY_PALETTE.length];
                            const typeNumber = `${String(groupIndex + 1).padStart(2, '0')}.${String(typeIndex + 1).padStart(2, '0')}`;
                            return (
                              <article
                                key={item.id}
                                className={`taxonomy-type palette-${typePalette}${typeOpen ? ' is-open' : ''}`}
                              >
                                <div className="taxonomy-type__row">
                                  <span className="taxonomy-type__num" aria-hidden="true">
                                    {typeNumber}
                                  </span>
                                  <div className="taxonomy-type__main">
                                    <div className="taxonomy-type__head">
                                      <h4 className="taxonomy-type__name">{item.name}</h4>
                                      <span className="taxonomy-type__source">
                                        {item.source === 'reference' ? 'Reference sub-service' : 'Brandzy addition'}
                                      </span>
                                    </div>
                                    <p className="taxonomy-type__description">{item.description}</p>
                                    <div className="taxonomy-type__offerings-row">
                                      <span className="taxonomy-type__offerings-label">Offerings</span>
                                      <ul className="taxonomy-type__offering-tags">
                                        {item.offerings.map((offering) => (
                                          <li key={offering.name}>{offering.name}</li>
                                        ))}
                                      </ul>
                                    </div>
                                  </div>
                                  <div className="taxonomy-type__actions">
                                    <button
                                      type="button"
                                      className="taxonomy-type__trigger"
                                      aria-expanded={typeOpen}
                                      aria-controls={`type-panel-${item.id}`}
                                      onClick={() => toggleType(item.id)}
                                    >
                                      <span>{typeOpen ? 'Hide offerings' : 'Offering details'}</span>
                                      <span className="taxonomy-type__mark" aria-hidden="true">
                                        {typeOpen ? '−' : '+'}
                                      </span>
                                    </button>
                                    <Link
                                      to={`${service.route}/${item.id}`}
                                      className="taxonomy-type__link"
                                      aria-label={`Open the ${item.name} page`}
                                    >
                                      Open page <ArrowUpRight />
                                    </Link>
                                  </div>
                                </div>
                                {typeOpen && (
                                  <div id={`type-panel-${item.id}`} className="taxonomy-type__panel">
                                    <p className="taxonomy-type__panel-label">Offering details</p>
                                    <ul className="taxonomy-offerings">
                                      {item.offerings.map((offering) => (
                                        <li key={offering.name}>
                                          <strong>{offering.name}</strong>
                                          <span>{offering.description}</span>
                                        </li>
                                      ))}
                                    </ul>
                                    <Link
                                      to={`${service.route}/${item.id}`}
                                      className="text-link taxonomy-type__more"
                                    >
                                      Read the full {item.name} page <ArrowUpRight />
                                    </Link>
                                  </div>
                                )}
                              </article>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      <section
        className="section section--raised service-body"
        aria-label={`${service.name} deliverables and process`}
        data-accent={service.accent}
      >
        <div className="container service-layout">
          <div className="service-content">
            <Reveal className="service-section">
              <p className="kicker">05 / The output</p>
              <h2>What we deliver</h2>
              <ul className="editorial-list editorial-list--numbered">
                {service.deliverables.map((item, index) => (
                  <li key={item}>
                    <span>{String(index + 1).padStart(2, '0')}</span>
                    {item}
                  </li>
                ))}
              </ul>
            </Reveal>

            <Reveal className="service-section">
              <p className="kicker">06 / The rhythm</p>
              <h2>How the work moves</h2>
              <ol className="service-process">
                {service.process.map((step, index) => (
                  <li key={step.title}>
                    <span>{String(index + 1).padStart(2, '0')}</span>
                    <div>
                      <h3>{step.title}</h3>
                      <p>{step.detail}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </Reveal>

            <Reveal className="service-section">
              <p className="kicker">07 / What changes</p>
              <h2>Expected outcomes</h2>
              <ul className="editorial-list">
                {service.outcomes.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </Reveal>

            <Reveal className="service-limits">
              <p className="kicker kicker--light">Read this first</p>
              <h2>Limitations and dependencies</h2>
              <ul>
                {service.limitations.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </Reveal>
          </div>

          <aside className="service-aside">
            <div className="service-aside__sticky">
              <div className="service-aside__card service-aside__card--accent">
                <p className="kicker">Next step</p>
                <h3>{service.ctaLabel}</h3>
                <p>{service.summary}</p>
                <a href="#enquiry" className="btn btn--ink">
                  {service.ctaLabel} <ArrowUpRight />
                </a>
              </div>
              <Link to="/services" className="text-link service-aside__back">
                All 12 services <ArrowUpRight />
              </Link>
            </div>
          </aside>
        </div>
      </section>

      <section className="section section--raised related-services" aria-labelledby="related-title">
        <div className="container">
          <div className="related-services__head">
            <p className="kicker">Keep reading</p>
            <h2 id="related-title">Related services</h2>
          </div>
          <RevealGroup className="related-services__grid" stagger={55}>
            {related.map((item, index) => (
              <Link
                key={item.id}
                to={item.route}
                className="related-card"
                data-accent={item.accent}
                style={staggerItemStyle(index)}
              >
                <div className="related-card__top">
                  <span>{item.num}</span>
                  <StatusPill status={item.status} label={item.statusLabel} />
                </div>
                <h3>{item.name}</h3>
                <p>{item.summary}</p>
                <span className="related-card__meta">
                  {item.typeCount} types · {item.categoryCount} categories
                </span>
                <span className="related-card__link">
                  Read the service <ArrowUpRight />
                </span>
              </Link>
            ))}
          </RevealGroup>
        </div>
      </section>

      <section className="section section--dark enquiry-section" id="enquiry" aria-labelledby="service-enquiry-title">
        <div className="container enquiry-section__grid">
          <div className="enquiry-section__intro">
            <p className="kicker kicker--light">Next step</p>
            <h2 id="service-enquiry-title">Discuss {service.shortName} with the studio.</h2>
            <p>{service.summary}</p>
            <ol className="next-steps">
              {whatNext.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </div>
          <EnquiryForm initialService={service.slug} source="service_page" formId="enquiry-form" />
        </div>
      </section>
    </>
  );
}
