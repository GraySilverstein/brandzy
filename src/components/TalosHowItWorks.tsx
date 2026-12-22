import React, { useState } from 'react';

const STEPS = [
  {
    step: '01',
    title: 'Establish the context',
    desc: 'Define the business, its customers, objectives, positioning, resources, and constraints.'
  },
  {
    step: '02',
    title: 'Decide what matters',
    desc: 'Use that context to organise marketing priorities and develop a focused direction.'
  },
  {
    step: '03',
    title: 'Develop the work',
    desc: 'Translate the direction into campaign plans, messaging, copy, and other relevant creative outputs.'
  },
  {
    step: '04',
    title: 'Review before proceeding',
    desc: 'Evaluate the proposed work, make adjustments, and approve decisions before taking action.'
  }
];

export const TalosHowItWorks: React.FC = () => {
  const [activeStep, setActiveStep] = useState(0);

  return (
    <section id="how-it-works" className="talos-how-it-works-section" aria-labelledby="how-it-works-title">
      <div className="talos-how-it-works-container">
        {/* Left Column: Heading & Description */}
        <div className="talos-how-it-works-info">
          <p className="talos-eyebrow">FROM CONTEXT TO EXECUTION</p>
          <h2 id="how-it-works-title" className="talos-how-it-works-headline">
            A clearer path from understanding to action.
          </h2>
          <p className="talos-how-it-works-subtext">
            Each stage builds directly on what came before—ensuring marketing actions always trace back to business logic and owner sign-off.
          </p>
        </div>

        {/* Right Column: Stacked Stepped Cards */}
        <div className="talos-how-it-works-cards">
          {STEPS.map((item, idx) => (
            <div
              key={idx}
              className={`talos-workflow-card ${activeStep === idx ? 'talos-workflow-card--active' : ''}`}
              onMouseEnter={() => setActiveStep(idx)}
              onClick={() => setActiveStep(idx)}
            >
              <div className="talos-workflow-card__header">
                <span className="talos-workflow-card__icon" aria-hidden="true">*</span>
                <span className="talos-workflow-card__step">{item.step}</span>
              </div>
              <div className="talos-workflow-card__content">
                <h3 className="talos-workflow-card__title">{item.title}</h3>
                <p className="talos-workflow-card__desc">{item.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
