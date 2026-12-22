import React from 'react';

const CONTEXT_PILLARS = [
  {
    title: 'The Offer',
    desc: 'What you sell, what makes it distinctive, and your core business goals.'
  },
  {
    title: 'The Customer',
    desc: 'Who actually buys, the specific problems you solve, and why they choose you.'
  },
  {
    title: 'The Voice',
    desc: 'The genuine language, tone, and character that already feels like your brand.'
  },
  {
    title: 'The Limitations',
    desc: 'Your actual time, budget constraints, margins, and operational realities.'
  }
];

export const TalosAbout: React.FC = () => {
  return (
    <section id="about" className="talos-about-section" aria-labelledby="about-title">
      <div className="talos-about-container">
        <div className="talos-about-header">
          <p className="talos-eyebrow">A DIFFERENT APPROACH</p>
          <h2 id="about-title" className="talos-about-headline">
            Start with the business.<br />
            Then decide what the marketing should do.
          </h2>
          <div className="talos-about-text">
            <p>
              Effective marketing depends on more than producing content. It requires an understanding of the business, the people it serves, its goals, its positioning, and its limitations.
            </p>
            <p>
              Brandzy is designed to use that context to help businesses make more informed marketing decisions and translate them into practical work.
            </p>
            <p className="talos-about-highlight">
              The aim is to connect the reasoning behind a marketing decision with what gets created next.
            </p>
          </div>
        </div>

        {/* 4 Frosted Glass Context Anchors */}
        <div className="talos-about-grid">
          {CONTEXT_PILLARS.map((item, idx) => (
            <div key={idx} className="talos-glass-card">
              <span className="talos-glass-card__num">0{idx + 1}</span>
              <h3 className="talos-glass-card__title">{item.title}</h3>
              <p className="talos-glass-card__desc">{item.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
