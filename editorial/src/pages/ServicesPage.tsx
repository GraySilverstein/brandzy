import { useState } from 'react';
import { Link } from 'react-router-dom';

import {
  getServiceGroupLabel,
  services,
  site,
  statusFilterOptions,
  type StatusFilter,
} from '../content';
import { usePageMeta } from '../lib/seo';
import { ArrowUpRight } from '../components/Icons';
import { ClosingFeature } from '../components/ClosingFeature';
import { EditorialArt } from '../components/EditorialArt';
import { PageIntro } from '../components/PageIntro';
import { RevealGroup, staggerItemStyle } from '../components/RevealGroup';
import { StatusPill } from '../components/StatusPill';

const copy = site.pages.services;

export default function ServicesPage() {
  usePageMeta({
    title: copy.seo.title,
    description: copy.seo.description,
    path: '/services',
  });

  const [filter, setFilter] = useState<StatusFilter>('all');
  const [openServiceId, setOpenServiceId] = useState<string | null>(null);
  const visible = filter === 'all' ? services : services.filter((service) => service.status === filter);

  return (
    <>
      <PageIntro folio="03" kicker={copy.eyebrow} title={copy.title} deck={copy.intro}>
        <div className="services-legend">
          {copy.statusLegend.map((item) => (
            <div key={item.key} className="services-legend__item">
              <StatusPill status={item.key as 'available' | 'key_pending' | 'planned'} label={item.label} />
              <span>{item.meaning}</span>
            </div>
          ))}
        </div>
      </PageIntro>

      <div className="colour-ribbon" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
      </div>

      <section className="section section--paper services-catalogue" aria-labelledby="catalogue-title">
        <div className="container">
          <div className="services-toolbar">
            <div className="filter-group" role="group" aria-label="Filter services by availability">
              {statusFilterOptions.map((option) => {
                const count =
                  option.key === 'all'
                    ? services.length
                    : services.filter((service) => service.status === option.key).length;
                return (
                  <button
                    key={option.key}
                    type="button"
                    className={`filter-button${filter === option.key ? ' is-active' : ''}`}
                    aria-pressed={filter === option.key}
                    onClick={() => setFilter(option.key)}
                  >
                    {option.label} <span>{count}</span>
                  </button>
                );
              })}
            </div>
            <p className="services-toolbar__count" role="status" aria-live="polite">
              Showing {visible.length} of {services.length} services
            </p>
          </div>

          <h2 id="catalogue-title" className="visually-hidden">
            Service catalogue
          </h2>

          <RevealGroup className="services-grid" stagger={45}>
            {visible.map((service, index) => {
              const expanded = openServiceId === service.id;
              const isLead = service.id === 'seo';
              return (
                <article
                  key={service.id}
                  className={`service-card${service.featured ? ' service-card--featured' : ''}${
                    isLead ? ' service-card--lead' : ''
                  }${expanded ? ' is-expanded' : ''}`}
                  data-accent={service.accent}
                  style={staggerItemStyle(index)}
                >
                  <div className="service-card__top">
                    <span className="service-card__num" aria-hidden="true">{service.num}</span>
                    <span className="service-card__swatch" aria-hidden="true" />
                    <StatusPill status={service.status} label={service.statusLabel} />
                  </div>
                  <p className="service-card__group">
                    {getServiceGroupLabel(service.group)}
                    {service.featured && <span> · Featured</span>}
                  </p>
                  <div className="service-card__visual">
                    <EditorialArt
                      variant={service.artVariant}
                      sizes="(max-width: 700px) 92vw, (max-width: 1100px) 46vw, 420px"
                    />
                    <span className="service-card__visual-num" aria-hidden="true">
                      {service.num}
                    </span>
                  </div>
                  <h2>
                    <Link to={service.route}>{service.name}</Link>
                  </h2>
                  <p className="service-card__summary">{service.summary}</p>

                  <div className="service-card__taxonomy-meta">
                    <span>{service.categoryCount} categories</span>
                    <span aria-hidden="true">·</span>
                    <span>{service.typeCount} types</span>
                  </div>
                  <div className="service-card__categories" aria-label={`${service.name} categories`}>
                    {service.taxonomy.categories.map((group) => (
                      <span key={group.id}>{group.name}</span>
                    ))}
                  </div>

                  <div className="service-card__actions">
                    <button
                      type="button"
                      className="service-card__toggle"
                      aria-expanded={expanded}
                      aria-controls={`service-types-${service.id}`}
                      onClick={() => setOpenServiceId(expanded ? null : service.id)}
                    >
                      {expanded ? 'Hide types' : 'Explore types'}
                      <span className="service-card__toggle-mark" aria-hidden="true">
                        {expanded ? '−' : '+'}
                      </span>
                    </button>
                    <span className="service-card__short">{service.shortName}</span>
                  </div>

                  {expanded && (
                    <div id={`service-types-${service.id}`} className="service-card__taxonomy">
                      {service.taxonomy.categories.map((group) => (
                        <div key={group.id} className="service-card__category">
                          <p className="service-card__category-name">{group.name}</p>
                          <p className="service-card__category-summary">{group.summary}</p>
                          <div className="service-card__type-links">
                            {group.types.map((item) => (
                              <Link key={item.id} to={`${service.route}/${item.id}`}>
                                {item.name}
                              </Link>
                            ))}
                          </div>
                        </div>
                      ))}
                      <Link to={service.route} className="text-link service-card__open">
                        Open the {service.shortName} service <ArrowUpRight />
                      </Link>
                    </div>
                  )}

                  <div className="service-card__footer">
                    <Link to={service.route} className="text-link">
                      Explore service <ArrowUpRight />
                    </Link>
                  </div>
                </article>
              );
            })}
          </RevealGroup>

          <div className="catalogue-note">
            <p className="kicker">A note on availability</p>
            <p>
              Status labels describe what is ready now, not what we hope to offer later. Every service type
              inherits the availability of its parent service. If a service is marked planned, we will say so
              before any work begins.
            </p>
            <Link to="/contact" className="text-link">
              Ask which service fits <ArrowUpRight />
            </Link>
          </div>
        </div>
      </section>

      <ClosingFeature
        kicker="Not sure where to start?"
        title={copy.cta.title}
        body={copy.cta.body}
        ctaLabel={copy.cta.button.label}
        ctaHref={copy.cta.button.href}
      />
    </>
  );
}
