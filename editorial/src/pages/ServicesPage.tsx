import { useState } from 'react';
import { Link } from 'react-router-dom';

import {
  getServiceAccent,
  getServiceGroupLabel,
  services,
  site,
  statusFilterOptions,
  type StatusFilter,
} from '../content';
import { usePageMeta } from '../lib/seo';
import { ArrowUpRight } from '../components/Icons';
import { ClosingFeature } from '../components/ClosingFeature';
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

      <section className="section section--raised services-catalogue" aria-labelledby="catalogue-title">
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
            {visible.map((service, index) => (
              <article
                key={service.slug}
                className={`service-card${service.featured ? ' service-card--featured' : ''}`}
                data-accent={getServiceAccent(service.slug)}
                style={staggerItemStyle(index)}
              >
                <div className="service-card__top">
                  <span className="service-card__num">{service.num}</span>
                  <StatusPill status={service.status} label={service.statusLabel} />
                </div>
                <p className="service-card__group">
                  {getServiceGroupLabel(service.group)}
                  {service.featured && <span> · Featured</span>}
                </p>
                <h2>
                  <Link to={`/services/${service.slug}`}>{service.title}</Link>
                </h2>
                <p className="service-card__summary">{service.summary}</p>
                <div className="service-card__footer">
                  <Link to={`/services/${service.slug}`} className="text-link">
                    Explore service <ArrowUpRight />
                  </Link>
                  <span className="service-card__short">{service.shortTitle}</span>
                </div>
              </article>
            ))}
          </RevealGroup>

          <div className="catalogue-note">
            <p className="kicker">A note on availability</p>
            <p>
              Status labels describe what is ready now, not what we hope to offer later. If a service is marked
              planned, we will say so before any work begins.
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
