import { useSearchParams } from 'react-router-dom';

import { site } from '../content';
import { usePageMeta } from '../lib/seo';
import { ContactGrid } from '../components/ContactGrid';
import { EditorialArt } from '../components/EditorialArt';
import { EnquiryForm } from '../components/EnquiryForm';
import { PageIntro } from '../components/PageIntro';

const copy = site.pages.contact;
const homeContact = site.homepage.contact;

export default function ContactPage() {
  const [searchParams] = useSearchParams();
  const initialService = searchParams.get('service') || '';

  usePageMeta({
    title: copy.seo.title,
    description: copy.seo.description,
    path: '/contact',
  });

  return (
    <>
      <PageIntro folio="06" kicker={copy.eyebrow} title={copy.title} deck={copy.intro}>
        <div className="page-intro__facts">
          <span>{copy.responseNote}</span>
          <span>No sales script</span>
          <span>Issue 01 / Contact</span>
        </div>
      </PageIntro>

      <section className="contact-direct" aria-labelledby="contact-direct-title">
        <div className="container">
          <div className="contact-direct__head">
            <p className="kicker">{copy.direct.kicker}</p>
            <h2 id="contact-direct-title">{copy.direct.title}</h2>
            <p>{copy.direct.body}</p>
          </div>
          <ContactGrid variant="panel" />
        </div>
      </section>

      <section className="section section--raised contact-main" aria-labelledby="contact-form-title">
        <div className="container contact-main__grid">
          <div className="contact-main__intro">
            <p className="kicker">Before you write</p>
            <h2 id="contact-form-title">{homeContact.title}</h2>
            <p>{homeContact.body}</p>
            <figure className="contact-figure">
              <EditorialArt variant="contact" sizes="(max-width: 900px) 92vw, 520px" />
              <figcaption>Studio desk / Issue 01</figcaption>
            </figure>
            <ul className="contact-points">
              {homeContact.points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>

            <div className="contact-next">
              <p className="kicker">What happens next</p>
              <ol className="next-steps next-steps--light">
                {copy.whatNext.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>

            <p className="contact-note">
              This form is the studio&apos;s enquiry route. Your details are stored to respond to your request and
              are not added to a marketing list.
            </p>
          </div>

          <div className="contact-main__form">
            <EnquiryForm initialService={initialService} source="contact_page" formId="contact-form" />
          </div>
        </div>
      </section>
    </>
  );
}
