import React from 'react';

export const TalosDifferentiation: React.FC = () => {
  return (
    <section id="differentiation" className="talos-differentiation-section" aria-labelledby="diff-title">
      <div className="talos-differentiation-container">
        <p className="talos-eyebrow talos-eyebrow--dark">THE PRINCIPLE</p>

        <h2 id="diff-title" className="talos-differentiation-headline">
          Context before content.
        </h2>

        <div className="talos-differentiation-grid">
          <div className="talos-differentiation-column">
            <p className="talos-differentiation-lead">
              Many marketing workflows begin with a request to generate something: a post, an advertisement, an email, or a campaign.
            </p>
            <p className="talos-differentiation-body">
              Brandzy is being designed around a different starting point: understanding the business and why a particular piece of marketing should exist.
            </p>
          </div>

          <div className="talos-differentiation-column">
            <p className="talos-differentiation-body">
              That means connecting business context, marketing priorities, creative work, and human review in a single intended workflow.
            </p>
            <p className="talos-differentiation-body talos-differentiation-highlight">
              The ambition is not to create more marketing output for its own sake. It is to help businesses make better-informed decisions about what to communicate and why.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
};
