import { Link, useParams } from 'react-router-dom';

import {
  getRelatedServices,
  getRelatedTypes,
  getServiceTypeRecord,
  getServiceTypes,
  site,
} from '../content';
import { usePageMeta } from '../lib/seo';
import { usePointerGlow } from '../lib/pointerGlow';
import { ArrowRight, ArrowUpRight } from '../components/Icons';
import { ContourLines } from '../components/ContourLines';
import { EditorialArt } from '../components/EditorialArt';
import { EnquiryForm } from '../components/EnquiryForm';
import { Reveal } from '../components/Reveal';
import { StatusPill } from '../components/StatusPill';
import NotFoundPage from './NotFoundPage';

const whatNext = site.pages.contact.whatNext;

function availabilityNote(status: 'available' | 'key_pending' | 'planned'): string {
  if (status === 'available') {
    return 'Available now. This type is delivered as part of the parent service.';
  }
  if (status === 'key_pending') {
    return 'Ready · Key Pending. This type can be planned and scoped while platform access is completed.';
  }
  return 'Planned. This type is not yet delivered. Early scoping enquiries are welcome.';
}

export default function ServiceTypePage() {
  const { slug, typeId } = useParams<{ slug: string; typeId: string }>();
  const record = getServiceTypeRecord(slug, typeId);
  const heroRef = usePointerGlow<HTMLElement>();

  usePageMeta({
    title: record ? `${record.type.name} — ${record.service.name} | Brandzy` : 'Service type not found — Brandzy',
    description: record
      ? record.type.description
      : 'The requested service type page could not be found.',
    path: `/services/${slug || ''}/${typeId || ''}`,
    noindex: !record,
  });

  if (!record) {
    return <NotFoundPage />;
  }

  const { service, category, type } = record;
  const relatedTypes = getRelatedTypes(service, type.id, 4);
  const relatedServices = getRelatedServices(service, 3);
  const siblings = getServiceTypes(service).filter((item) => item.categoryId === category.id);

  return (
    <>
      <section
        ref={heroRef}
        className="service-hero service-type-hero surface-dark"
        aria-labelledby="type-title"
        data-accent={service.accent}
      >
        <ContourLines className="service-hero__contours" prism />
        <div className="container">
          <nav className="breadcrumb" aria-label="Breadcrumb">
            <Link to="/services">Services</Link>
            <span aria-hidden="true">/</span>
            <Link to={service.route}>{service.name}</Link>
            <span aria-hidden="true">/</span>
            <span className="breadcrumb__group">{category.name}</span>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{type.name}</span>
          </nav>

          <div className="service-type-hero__grid">
            <div className="service-type-hero__main">
              <p className="kicker kicker--light">
                Service {service.num} <span aria-hidden="true">·</span> {service.name}{' '}
                <span aria-hidden="true">·</span> {category.name}
              </p>
              <h1 id="type-title">{type.name}</h1>
              <p className="service-hero__deck">{type.description}</p>
              <div className="service-hero__actions">
                <a href="#type-enquiry" className="btn btn--paper btn--large">
                  {service.ctaLabel} <ArrowRight />
                </a>
                <StatusPill status={service.status} label={service.statusLabel} />
                <Link to={`${service.route}#types`} className="text-link text-link--light">
                  All {service.name} types <ArrowUpRight />
                </Link>
              </div>
            </div>

            <aside className="service-type-hero__card" aria-label={`${type.name} at a glance`}>
              <div className="service-hero__art">
                <EditorialArt
                  variant={service.artVariant}
                  priority
                  sizes="(max-width: 900px) 92vw, 420px"
                />
                <span className="service-hero__art-label">
                  Type {service.num} / {category.name}
                </span>
              </div>
              <dl>
                <div>
                  <dt>Parent service</dt>
                  <dd>{service.name}</dd>
                </div>
                <div>
                  <dt>Category</dt>
                  <dd>{category.name}</dd>
                </div>
                <div>
                  <dt>Availability</dt>
                  <dd>{service.statusLabel} (inherited)</dd>
                </div>
                <div>
                  <dt>Offerings</dt>
                  <dd>{type.offerings.length} specific offerings</dd>
                </div>
                <div>
                  <dt>Source</dt>
                  <dd>{type.source === 'reference' ? 'Reference sub-service' : 'Brandzy addition'}</dd>
                </div>
              </dl>
            </aside>
          </div>
        </div>
      </section>

      <div className={`taxonomy-availability taxonomy-availability--${service.status}`} role="note">
        <div className="container taxonomy-availability__inner">
          <StatusPill status={service.status} label={service.statusLabel} />
          <p>{availabilityNote(service.status)}</p>
        </div>
      </div>

      <section
        className="section section--paper service-type-offerings"
        aria-labelledby="type-offerings-title"
        data-accent={service.accent}
      >
        <div className="container service-type-offerings__grid">
          <div className="service-type-offerings__main">
            <Reveal>
              <p className="kicker">05 / Specific offerings</p>
              <h2 id="type-offerings-title">What this type includes.</h2>
              <p className="service-type-offerings__lead">{type.description}</p>
            </Reveal>

            <ol className="offering-list">
              {type.offerings.map((offering, index) => (
                <li key={offering.name}>
                  <span className="offering-list__num">{String(index + 1).padStart(2, '0')}</span>
                  <div>
                    <h3>{offering.name}</h3>
                    <p>{offering.description}</p>
                  </div>
                </li>
              ))}
            </ol>

            <div className="type-context">
              <p className="kicker">In this category</p>
              <h3>{category.name}</h3>
              <p>{category.summary}</p>
              <div className="type-context__links">
                {siblings.map((item) =>
                  item.id === type.id ? (
                    <span key={item.id} className="type-context__current" aria-current="page">
                      {item.name}
                    </span>
                  ) : (
                    <Link key={item.id} to={item.route}>
                      {item.name} <ArrowUpRight />
                    </Link>
                  ),
                )}
              </div>
            </div>
          </div>

          <aside className="service-type-aside">
            <div className="service-type-aside__visual">
              <EditorialArt variant={service.artVariant} sizes="(max-width: 900px) 92vw, 360px" />
              <span>Service file {service.num}</span>
            </div>
            <div className="service-type-aside__card">
              <p className="kicker">Parent service</p>
              <h3>{service.name}</h3>
              <p>{service.summary}</p>
              <p className="service-type-aside__meta">
                {service.categoryCount} categories · {service.typeCount} types
              </p>
              <Link to={service.route} className="btn btn--ink">
                Explore {service.shortName} <ArrowUpRight />
              </Link>
            </div>
          </aside>
        </div>
      </section>

      {relatedTypes.length > 0 && (
        <section className="section section--raised related-services" aria-labelledby="more-types-title">
          <div className="container">
            <div className="related-services__head">
              <p className="kicker">More in {service.name}</p>
              <h2 id="more-types-title">Related service types</h2>
            </div>
            <div className="related-services__grid">
              {relatedTypes.map((item) => (
                <Link
                  key={item.id}
                  to={item.route}
                  className="related-card"
                  data-accent={service.accent}
                >
                  <div className="related-card__top">
                    <span>{service.num}</span>
                    <span className="related-card__category">{item.categoryName}</span>
                  </div>
                  <h3>{item.name}</h3>
                  <p>{item.description}</p>
                  <span className="related-card__link">
                    Read the type <ArrowUpRight />
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="section section--dark service-related-strip" aria-labelledby="type-related-services-title">
        <div className="container">
          <div className="related-services__head">
            <p className="kicker kicker--light">Related Brandzy services</p>
            <h2 id="type-related-services-title">Keep exploring the studio.</h2>
          </div>
          <div className="service-related-strip__grid">
            {relatedServices.map((item) => (
              <Link key={item.id} to={item.route} data-accent={item.accent}>
                <span className="service-related-strip__num">{item.num}</span>
                <span className="service-related-strip__body">
                  <strong>{item.name}</strong>
                  <small>{item.typeCount} types · {item.statusLabel}</small>
                </span>
                <ArrowUpRight />
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="section section--dark enquiry-section" id="type-enquiry" aria-labelledby="type-enquiry-title">
        <div className="container enquiry-section__grid">
          <div className="enquiry-section__intro">
            <p className="kicker kicker--light">Next step</p>
            <h2 id="type-enquiry-title">Discuss {type.name} with the studio.</h2>
            <p>{type.description}</p>
            <ol className="next-steps">
              {whatNext.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </div>
          <EnquiryForm initialService={service.slug} source="service_type_page" formId="type-enquiry-form" />
        </div>
      </section>
    </>
  );
}
