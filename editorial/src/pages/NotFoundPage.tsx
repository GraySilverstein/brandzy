import { Link } from 'react-router-dom';

import { usePageMeta } from '../lib/seo';
import { ArrowUpRight } from '../components/Icons';
import { PageIntro } from '../components/PageIntro';

export default function NotFoundPage() {
  usePageMeta({
    title: 'Page not found — Brandzy',
    description: 'The requested page could not be found.',
    path: '/404',
    noindex: true,
  });

  return (
    <>
      <PageIntro
        folio="00"
        kicker="404 / Off the page"
        title="This page missed the edition."
        deck="The address may be wrong, or the page may have moved. These are the best places to pick up the issue again."
      >
        <div className="page-intro__facts">
          <span>Issue 01</span>
          <span>Page not found</span>
          <span>Return to the index</span>
        </div>
      </PageIntro>

      <section className="section section--raised not-found">
        <div className="container not-found__grid">
          <Link to="/" className="not-found__card">
            <span>01</span>
            <h2>Home</h2>
            <p>Return to the cover story and the editor&apos;s note.</p>
            <span className="text-link">
              Open the issue <ArrowUpRight />
            </span>
          </Link>
          <Link to="/services" className="not-found__card">
            <span>02</span>
            <h2>Services</h2>
            <p>Browse the twelve-service index, with honest availability on every entry.</p>
            <span className="text-link">
              Open the catalogue <ArrowUpRight />
            </span>
          </Link>
          <Link to="/resources" className="not-found__card">
            <span>03</span>
            <h2>The Journal</h2>
            <p>Read practical notes on search, branding and marketing planning.</p>
            <span className="text-link">
              Read the notes <ArrowUpRight />
            </span>
          </Link>
          <Link to="/contact" className="not-found__card">
            <span>04</span>
            <h2>Contact</h2>
            <p>Tell us what you are working on and what you would like to change.</p>
            <span className="text-link">
              Start a conversation <ArrowUpRight />
            </span>
          </Link>
        </div>
      </section>
    </>
  );
}
