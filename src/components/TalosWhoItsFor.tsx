import React from 'react';

const AUDIENCES = [
  {
    tag: 'FOUNDERS & TEAMS',
    title: 'Founders and small teams',
    desc: 'Bring structure to marketing without having to coordinate every decision across disconnected tools.'
  },
  {
    tag: 'E-COMMERCE',
    title: 'E-commerce businesses',
    desc: 'Connect your products, customers, positioning, and marketing objectives to more purposeful campaign planning.'
  },
  {
    tag: 'GROWING PROCESS',
    title: 'Businesses building their marketing process',
    desc: 'Develop a repeatable approach to planning and creating marketing work as the business evolves.'
  }
];

export const TalosWhoItsFor: React.FC = () => {
  return (
    <section id="for-businesses" className="talos-who-section" aria-labelledby="who-title">
      <div className="talos-who-container">
        <div className="talos-who-header">
          <p className="talos-eyebrow talos-eyebrow--dark">BUILT AROUND GROWING BUSINESSES</p>
          <h2 id="who-title" className="talos-who-headline">
            For businesses that need more direction, not more noise.
          </h2>
        </div>

        <div className="talos-who-grid">
          {AUDIENCES.map((item, idx) => (
            <div key={idx} className="talos-who-card">
              <span className="talos-who-card__tag">{item.tag}</span>
              <h3 className="talos-who-card__title">{item.title}</h3>
              <p className="talos-who-card__desc">{item.desc}</p>
            </div>
          ))}
        </div>

        <div className="talos-who-closing">
          <p className="talos-who-closing__text">
            Brandzy is being developed for businesses that want a more coherent marketing workflow while keeping ownership of their brand and decisions.
          </p>
        </div>
      </div>
    </section>
  );
};
