import { Link, useParams } from 'react-router-dom';

import { getResource, getResourceArt, readMinutes, resources, site } from '../content';
import { usePageMeta } from '../lib/seo';
import { ArrowUpRight } from '../components/Icons';
import { ClosingFeature } from '../components/ClosingFeature';
import { EditorialArt } from '../components/EditorialArt';
import { PageIntro } from '../components/PageIntro';
import { Reveal } from '../components/Reveal';
import { RevealGroup, staggerItemStyle } from '../components/RevealGroup';
import NotFoundPage from './NotFoundPage';

const contactCopy = site.pages.contact;
const homeContact = site.homepage.contact;

export default function ResourceDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const resource = getResource(slug);

  usePageMeta({
    title: resource ? `${resource.title} — Brandzy` : 'Journal note not found — Brandzy',
    description: resource ? resource.excerpt : 'The requested journal note could not be found.',
    path: `/resources/${slug || ''}`,
    type: 'article',
    noindex: !resource,
  });

  if (!resource) {
    return <NotFoundPage />;
  }

  const more = resources.filter((item) => item.slug !== resource.slug);

  return (
    <>
      <PageIntro
        folio="05"
        kicker={`The Journal · ${resource.category}`}
        title={resource.title}
        deck={resource.excerpt}
      >
        <div className="article-meta">
          <span>{readMinutes(resource)} min read</span>
          <span>Issue 01 / 2026</span>
          <span>Brandzy Studio</span>
        </div>
      </PageIntro>

      <article className="section section--raised article-body" aria-label={resource.title}>
        <div className="container article-body__grid">
          <aside className="article-body__aside">
            <p className="kicker">Filed under</p>
            <p className="article-body__category">{resource.category}</p>
            <p>{readMinutes(resource)} min read</p>
            <Link to="/resources" className="text-link">
              All journal notes <ArrowUpRight />
            </Link>
          </aside>
          <Reveal>
            <figure className="article-figure" data-accent={getResourceArt(resource).accent}>
              <EditorialArt
                variant={getResourceArt(resource).variant}
                priority
                sizes="(max-width: 900px) 92vw, 720px"
              />
              <figcaption>Journal artwork / {resource.category}</figcaption>
            </figure>
            <div className="prose" dangerouslySetInnerHTML={{ __html: resource.body }} />
          </Reveal>
        </div>
      </article>

      <section className="section section--dark article-next" aria-labelledby="article-next-title">
        <div className="container">
          <div className="section-head">
            <div className="section-head__main">
              <p className="kicker kicker--light">Keep reading</p>
              <h2 id="article-next-title">More from The Journal</h2>
            </div>
            <div className="section-head__side">
              <Link to="/resources" className="text-link text-link--light">
                All notes <ArrowUpRight />
              </Link>
            </div>
          </div>
          <RevealGroup className="journal-next-grid" stagger={65}>
            {more.map((item, index) => (
              <Link
                key={item.slug}
                to={`/resources/${item.slug}`}
                className="journal-next-card"
                style={staggerItemStyle(index)}
              >
                <p className="kicker kicker--light">{item.category}</p>
                <h3>{item.title}</h3>
                <p>{item.excerpt}</p>
                <span>
                  Read the note <ArrowUpRight />
                </span>
              </Link>
            ))}
          </RevealGroup>
        </div>
      </section>

      <ClosingFeature
        kicker="Talk it through"
        title={contactCopy.title}
        body={homeContact.body}
        ctaLabel="Contact the studio"
      />
    </>
  );
}
