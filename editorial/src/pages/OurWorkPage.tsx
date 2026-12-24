import { Link } from 'react-router-dom';

import { site } from '../content';
import { usePageMeta } from '../lib/seo';
import { ArrowUpRight } from '../components/Icons';
import { ClosingFeature } from '../components/ClosingFeature';
import { EditorialArt } from '../components/EditorialArt';
import { PageIntro } from '../components/PageIntro';
import { RevealGroup, staggerItemStyle } from '../components/RevealGroup';

const work = site.pages.ourWork;

export default function OurWorkPage() {
  usePageMeta({
    title: work.seo.title,
    description: work.seo.description,
    path: '/our-work',
  });

  return (
    <>
      <PageIntro folio="04" kicker={work.eyebrow} title={work.title} deck={work.intro}>
        <div className="page-intro__facts">
          <span>Portfolio</span>
          <span>In preparation</span>
          <span>Published with permission only</span>
        </div>
      </PageIntro>

      <section className="section section--raised work-empty" aria-labelledby="work-empty-title">
        <div className="container work-empty__grid">
          <div className="work-empty__visual" aria-hidden="true">
            <EditorialArt variant="work" className="work-empty__art" />
            <span className="work-empty__folio">Portfolio / 2026</span>
            <span className="work-empty__word">NOT YET</span>
            <span className="work-empty__note">No borrowed logos. No invented results.</span>
          </div>
          <div className="work-empty__copy">
            <p className="kicker">Current status</p>
            <h2 id="work-empty-title">{work.emptyState.title}</h2>
            <p>{work.emptyState.body}</p>
            <Link to={work.emptyState.cta.href} className="btn btn--ink btn--large">
              {work.emptyState.cta.label} <ArrowUpRight />
            </Link>
          </div>
        </div>
      </section>

      <section className="section section--dark work-documentation" aria-labelledby="documentation-title">
        <div className="container">
          <div className="section-head">
            <div className="section-head__main">
              <p className="kicker kicker--light">The standard</p>
              <h2 id="documentation-title">{work.howWeDocumentTitle}</h2>
            </div>
            <div className="section-head__side">
              <p>{work.howWeDocumentBody}</p>
            </div>
          </div>

          <RevealGroup as="ol" className="documentation-list" stagger={55}>
            {work.documentFields.map((field, index) => (
              <li key={field.label} style={staggerItemStyle(index)}>
                <span className="documentation-list__num">{String(index + 1).padStart(2, '0')}</span>
                <div>
                  <h3>{field.label}</h3>
                  <p>{field.note}</p>
                </div>
              </li>
            ))}
          </RevealGroup>
        </div>
      </section>

      <ClosingFeature
        kicker="Talk to the studio"
        title="Want to see relevant work in conversation?"
        body="Tell us about your sector and goals. We will share relevant experience directly, without turning an unapproved project into a public case study."
        ctaLabel="Start a conversation"
      />
    </>
  );
}
