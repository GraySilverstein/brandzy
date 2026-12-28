import { Link } from 'react-router-dom';

import { getResourceArt, readMinutes, resources, site } from '../content';
import { usePageMeta } from '../lib/seo';
import { ArrowUpRight } from '../components/Icons';
import { ClosingFeature } from '../components/ClosingFeature';
import { EditorialArt } from '../components/EditorialArt';
import { PageIntro } from '../components/PageIntro';
import { RevealGroup, staggerItemStyle } from '../components/RevealGroup';

const copy = site.pages.resources;

export default function ResourcesPage() {
  usePageMeta({
    title: copy.seo.title,
    description: copy.seo.description,
    path: '/resources',
  });

  return (
    <>
      <PageIntro folio="05" kicker="The Journal" title={copy.title} deck={copy.intro}>
        <div className="page-intro__facts">
          <span>{resources.length} original notes</span>
          <span>No filler</span>
          <span>Issue 01 / The Journal</span>
        </div>
      </PageIntro>

      <section className="section section--raised journal-index" aria-labelledby="journal-index-title">
        <div className="container">
          <div className="journal-index__head">
            <p className="kicker">Practical notes</p>
            <h2 id="journal-index-title">Read, then make something useful.</h2>
            <p>
              Short guides on search, branding and marketing planning. They are written to be useful without
              jargon, and they do not promise outcomes that cannot be measured.
            </p>
          </div>

          <RevealGroup className="journal-grid" stagger={65}>
            {resources.map((resource, index) => (
              <article
                key={resource.slug}
                className={`journal-card${index === 0 ? ' journal-card--lead' : ''}`}
                data-accent={getResourceArt(resource).accent}
                style={staggerItemStyle(index)}
              >
                <div className="journal-card__visual">
                  <EditorialArt
                    variant={getResourceArt(resource).variant}
                    priority={index === 0}
                    sizes="(max-width: 700px) 92vw, (max-width: 1100px) 46vw, 560px"
                  />
                  <span>Journal file / {String(index + 1).padStart(2, '0')}</span>
                </div>
                <div className="journal-card__top">
                  <span className="journal-card__num">{String(index + 1).padStart(2, '0')}</span>
                  <span className="journal-card__category">{resource.category}</span>
                </div>
                <h3>
                  <Link to={`/resources/${resource.slug}`}>{resource.title}</Link>
                </h3>
                <p>{resource.excerpt}</p>
                <div className="journal-card__footer">
                  <span>{readMinutes(resource)} min read</span>
                  <Link to={`/resources/${resource.slug}`} className="text-link">
                    Read the note <ArrowUpRight />
                  </Link>
                </div>
              </article>
            ))}
          </RevealGroup>
        </div>
      </section>

      <ClosingFeature
        kicker="From page to practice"
        title={copy.cta.title}
        body={copy.cta.body}
        ctaLabel={copy.cta.button.label}
        ctaHref={copy.cta.button.href}
      />
    </>
  );
}
