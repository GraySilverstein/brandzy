import { Link, useParams } from 'react-router-dom';

import {
  getRelatedServices,
  getService,
  getServiceAccent,
  getServiceArtVariant,
  getServiceGroupLabel,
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

export default function ServiceDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const service = getService(slug);
  const heroRef = usePointerGlow<HTMLElement>();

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

  return (
    <>
      <section
        ref={heroRef}
        className="service-hero surface-dark"
        aria-labelledby="service-title"
        data-accent={getServiceAccent(service.slug)}
      >
        <ContourLines className="service-hero__contours" />
        <div className="container">
          <nav className="breadcrumb" aria-label="Breadcrumb">
            <Link to="/services">Services</Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{service.title}</span>
          </nav>

          <div className="service-hero__grid">
            <div className="service-hero__main">
              <p className="kicker kicker--light">
                Service {service.num} <span aria-hidden="true">·</span> {getServiceGroupLabel(service.group)}
              </p>
              <h1 id="service-title">{service.title}</h1>
              <p className="service-hero__deck">{service.summary}</p>
              <div className="service-hero__actions">
                <a href="#enquiry" className="btn btn--paper btn--large">
                  {service.ctaLabel} <ArrowRight />
                </a>
                <StatusPill status={service.status} label={service.statusLabel} />
              </div>
            </div>

            <aside className="service-hero__card" aria-label={`${service.title} at a glance`}>
              <div className="service-hero__art">
                <EditorialArt variant={getServiceArtVariant(service.slug)} />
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
                  <dt>Short name</dt>
                  <dd>{service.shortTitle}</dd>
                </div>
              </dl>
              <p>{service.summary}</p>
            </aside>
          </div>
        </div>
      </section>

      <section className="section section--raised service-body" aria-label={`${service.title} details`}>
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

            <Reveal className="service-section">
              <p className="kicker">04 / The output</p>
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
              <p className="kicker">05 / The rhythm</p>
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
              <p className="kicker">06 / What changes</p>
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
              <div className="service-aside__card">
                <p className="kicker">At a glance</p>
                <StatusPill status={service.status} label={service.statusLabel} />
                <dl>
                  <div>
                    <dt>Service</dt>
                    <dd>{service.title}</dd>
                  </div>
                  <div>
                    <dt>Group</dt>
                    <dd>{getServiceGroupLabel(service.group)}</dd>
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

      <section className="section section--raised related-services" aria-labelledby="related-title">
        <div className="container">
          <div className="related-services__head">
            <p className="kicker">Keep reading</p>
            <h2 id="related-title">Related services</h2>
          </div>
          <RevealGroup className="related-services__grid" stagger={55}>
            {related.map((item, index) => (
              <Link
                key={item.slug}
                to={`/services/${item.slug}`}
                className="related-card"
                data-accent={getServiceAccent(item.slug)}
                style={staggerItemStyle(index)}
              >
                <div className="related-card__top">
                  <span>{item.num}</span>
                  <StatusPill status={item.status} label={item.statusLabel} />
                </div>
                <h3>{item.title}</h3>
                <p>{item.summary}</p>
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
            <h2 id="service-enquiry-title">Discuss {service.shortTitle.toLowerCase()} with the studio.</h2>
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
