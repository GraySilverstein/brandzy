import { site } from '../content';
import { usePageMeta } from '../lib/seo';
import { PageIntro } from '../components/PageIntro';

interface LegalPageProps {
  kind: 'privacy' | 'terms';
}

export default function LegalPage({ kind }: LegalPageProps) {
  const page = kind === 'privacy' ? site.pages.legal.privacy : site.pages.legal.terms;

  usePageMeta({
    title: page.seoTitle,
    description: page.seoDescription,
    path: `/${page.slug}`,
    noindex: true,
  });

  return (
    <>
      <PageIntro
        folio="07"
        kicker="Legal / draft"
        title={page.title}
        deck="This page is a draft. Business details, governing law and legal review are not complete. It is not published as final legal advice."
      >
        <div className="page-intro__facts">
          <span>Draft status</span>
          <span>Legal review required</span>
          <span>Issue 01 / Legal</span>
        </div>
      </PageIntro>

      <section className="section section--raised legal-body">
        <div className="container legal-body__grid">
          <aside className="legal-body__aside">
            <p className="kicker">Document</p>
            <p>{page.title}</p>
            <p>Last prepared: 24 December 2026</p>
            <p className="legal-body__status">Status: draft for owner and legal review.</p>
          </aside>
          <div className="prose prose--legal" dangerouslySetInnerHTML={{ __html: page.body }} />
        </div>
      </section>
    </>
  );
}
