import React from 'react';

const CAPABILITIES_DATA = [
  {
    step: '01',
    title: 'Understand the business',
    desc: 'Bring together the context that shapes your marketing: your offer, audience, positioning, brand voice, objectives, and constraints.',
    icon: (
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <circle cx="12" cy="12" r="10" />
        <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
        <path d="M2 12h20" />
      </svg>
    ),
    isAccent: true
  },
  {
    step: '02',
    title: 'Find the priorities',
    desc: 'Use that context to structure marketing goals, identify areas of focus, and develop a clearer direction for the work ahead.',
    icon: (
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="18" cy="5" r="3" />
        <circle cx="6" cy="12" r="3" />
        <circle cx="18" cy="19" r="3" />
        <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
        <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
      </svg>
    ),
    isAccent: false
  },
  {
    step: '03',
    title: 'Turn strategy into creative work',
    desc: 'Translate marketing priorities into campaign concepts, messaging, copy, and content ideas that fit the business.',
    icon: (
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <line x1="4" y1="4" x2="4" y2="20" />
        <line x1="9" y1="4" x2="9" y2="20" />
        <line x1="14" y1="4" x2="14" y2="20" strokeWidth="3" />
        <line x1="19" y1="4" x2="19" y2="20" />
      </svg>
    ),
    isAccent: false
  },
  {
    step: '04',
    title: 'Keep decisions in your hands',
    desc: 'Review proposed work and retain control over important decisions and approvals. Marketing assistance should support your judgement, not silently replace it.',
    icon: (
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        <path d="M9 12l2 2 4-4" />
      </svg>
    ),
    isAccent: false
  }
];

export const TalosCapabilities: React.FC = () => {
  return (
    <section id="capabilities" className="talos-capabilities-section" aria-labelledby="capabilities-title">
      <div className="talos-capabilities-container">
        <div className="talos-capabilities-header">
          <p className="talos-eyebrow talos-eyebrow--dark">WHAT BRANDZY IS DESIGNED TO HELP WITH</p>
          <h2 id="capabilities-title" className="talos-capabilities-headline">
            Capabilities grounded in your actual business.
          </h2>
        </div>

        <div className="talos-capabilities-grid">
          {CAPABILITIES_DATA.map((card, idx) => (
            <div
              key={idx}
              className={`talos-cap-card ${card.isAccent ? 'talos-cap-card--accent' : 'talos-cap-card--light'}`}
            >
              <div className="talos-cap-card__header">
                <div className="talos-cap-card__icon" aria-hidden="true">
                  {card.icon}
                </div>
                <span className="talos-cap-card__step">{card.step}</span>
              </div>
              <div className="talos-cap-card__body">
                <h3 className="talos-cap-card__title">{card.title}</h3>
                <p className="talos-cap-card__desc">{card.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
