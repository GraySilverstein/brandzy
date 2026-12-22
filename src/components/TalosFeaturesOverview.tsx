import React from 'react';

const FEATURE_OVERVIEW_CARDS = [
  {
    image: '/assets/peach/frame-1707479758-1.jpg',
    title: 'Business Intelligence',
    desc: 'Understand your business context, products, customers and opportunities through connected information.'
  },
  {
    image: '/assets/peach/frame-1707479758-2.jpg',
    title: 'Marketing Intelligence',
    desc: 'Develop strategies, creative campaigns and coordinated execution around your business objectives.'
  },
  {
    image: '/assets/peach/frame-1707479758.jpg',
    title: 'Performance Intelligence',
    desc: 'Understand campaign outcomes, identify trends and turn performance data into opportunities.'
  },
  {
    image: '/assets/peach/frame-1707479971.jpg',
    title: 'Governance & Compliance',
    desc: 'Assess relevant activities against applicable Indian regulations with traceable supporting evidence.'
  }
];

export const TalosFeaturesOverview: React.FC = () => {
  return (
    <section className="pwb-flex-grid-wrap talos-feat-overview-wrap" id="ilwyn-2-2" aria-labelledby="ispyh-2-2-2-3-2-6">
      <div className="pwb-flex-grid-wrap talos-feat-overview-header talos-reveal" id="i1lwz-5-2">
        <div className="pwb-flex-grid-wrap talos-feat-title-group" id="i1lwz-2-6-2">
          <h4 className="pw-user-text-style-47248e95-3515-4423-8189-0bbe15d8728f talos-eyebrow" id="ispyh-2-3-2-3-2-2-2-3-2-2">
            THE BRANDZY ECOSYSTEM
          </h4>
          <div className="pwb-flex-grid-wrap" id="i1lwz-2-6-2-6">
            <h2 className="pw-user-text-style-9711fa5c-ea00-4752-8af0-945c28ef776e talos-section-headline" id="ispyh-2-2-2-3-2-6">
              Four dimensions of connected intelligence.
            </h2>
            <p className="pw-user-text-style-3045d4e5-cceb-462e-a2d3-aff6a744df83 talos-section-subtext" id="ispyh-2-3-5-2-4">
              Brandzy brings together the intelligence needed to understand your business, make informed decisions, execute with purpose and maintain responsible oversight.
            </p>
          </div>
        </div>
      </div>

      <div className="pwb-flex-grid-wrap talos-feat-cards-grid" id="i1lwz-2-4-2-3">
        {FEATURE_OVERVIEW_CARDS.map((card, idx) => (
          <div key={idx} className={`pwb-flex-grid-wrap talos-feat-card talos-reveal talos-delay-${idx + 1}`} id={`feat-card-${idx}`}>
            <div className="pw-block-style talos-feat-card-media">
              <img
                className="pw-image-style talos-feat-card-img"
                src={card.image}
                alt={card.title}
                loading="lazy"
              />
            </div>
            <div className="pw-block-style talos-feat-card-body">
              <h3 className="pw-user-text-style-68210bff-519a-4c4d-8aa2-b3b5be3cb987 talos-feat-card-title">
                {card.title}
              </h3>
              <p className="pw-user-text-style-24b64575-cd02-447f-8652-42c6ba02cfec talos-feat-card-desc">
                {card.desc}
              </p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};
