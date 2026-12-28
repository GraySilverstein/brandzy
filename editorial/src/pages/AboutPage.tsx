import { Link } from 'react-router-dom';

import { site } from '../content';
import { usePageMeta } from '../lib/seo';
import { ArrowUpRight } from '../components/Icons';
import { ClosingFeature } from '../components/ClosingFeature';
import { EditorialArt } from '../components/EditorialArt';
import { PageIntro } from '../components/PageIntro';
import { Reveal } from '../components/Reveal';
import { RevealGroup, staggerItemStyle } from '../components/RevealGroup';

const about = site.pages.about;

export default function AboutPage() {
  usePageMeta({
    title: about.seo.title,
    description: about.seo.description,
    path: '/about',
  });

  return (
    <>
      <PageIntro folio="02" kicker={about.eyebrow} title={about.title} deck={about.intro}>
        <div className="page-intro__facts">
          <span>Independent studio</span>
          <span>Strategy · Creative · Digital</span>
          <span>Issue 01 / About</span>
        </div>
      </PageIntro>

      <section className="section section--raised about-story" aria-labelledby="about-story-title">
        <div className="container about-story__grid">
          <aside className="about-story__aside">
            <p className="kicker">The studio</p>
            <p className="about-story__mark" aria-hidden="true">
              02
            </p>
            <p>
              A professional digital marketing studio for businesses, startups, e-commerce brands and
              organisations.
            </p>
            <Link to="/contact" className="text-link">
              Start a conversation <ArrowUpRight />
            </Link>
          </aside>

          <div className="about-story__body">
            <figure className="about-figure">
              <EditorialArt variant="about" sizes="(max-width: 900px) 92vw, 760px" />
              <figcaption>Studio plates / the working wall</figcaption>
            </figure>
            <h2 id="about-story-title" className="visually-hidden">
              About the studio
            </h2>
            {about.sections.map((section, index) => (
              <Reveal key={section.title} className="about-section" delay={index * 0.04}>
                <p className="about-section__index">{String(index + 1).padStart(2, '0')}</p>
                <div>
                  <h3>{section.title}</h3>
                  {section.body.map((paragraph) => (
                    <p key={paragraph}>{paragraph}</p>
                  ))}
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="section section--dark about-principles" aria-labelledby="principles-title">
        <div className="container about-principles__grid">
          <Reveal className="about-principles__intro">
            <p className="kicker kicker--light">What we believe</p>
            <h2 id="principles-title">A short list of rules we do not want to break.</h2>
            <p>
              These principles shape how we scope work, give advice and report progress. They are practical
              commitments, not decoration.
            </p>
          </Reveal>
          <RevealGroup as="ol" className="principles-list" stagger={55}>
            {about.principles.map((principle, index) => (
              <li key={principle} style={staggerItemStyle(index)}>
                <span>{String(index + 1).padStart(2, '0')}</span>
                <p>{principle}</p>
              </li>
            ))}
          </RevealGroup>
        </div>
      </section>

      <ClosingFeature
        kicker="Work with the studio"
        title={about.cta.title}
        body={about.cta.body}
        ctaLabel={about.cta.button.label}
        ctaHref={about.cta.button.href}
      />
    </>
  );
}
