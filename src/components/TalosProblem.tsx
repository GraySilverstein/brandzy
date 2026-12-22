import React from 'react';

export const TalosProblem: React.FC = () => {
  return (
    <section id="the-problem" className="talos-problem-section" aria-labelledby="problem-title">
      <div className="talos-problem-container">
        <p className="talos-eyebrow">THE CHALLENGE</p>

        <h2 id="problem-title" className="talos-problem-headline">
          Marketing shouldn't feel like a collection of disconnected decisions.
        </h2>

        <div className="talos-problem-body">
          <p>
            Understanding your customers, deciding what to communicate, planning campaigns, and creating content often happen across separate tools and scattered workflows.
          </p>
          <p>
            The result is more coordination, repeated work, and marketing activity that doesn't always connect to a clear direction.
          </p>
          <p className="talos-problem-highlight">
            Brandzy is being built to bring that process into one more coherent workflow.
          </p>
        </div>
      </div>
    </section>
  );
};
