import React from 'react';

const STATS_DATA = [
  { metric: '01', label: 'Connected Understanding', desc: 'Bring relevant business information together and reduce fragmented decision-making.' },
  { metric: '02', label: 'Context-driven Strategy', desc: 'Make recommendations and marketing decisions with a better understanding of your business.' },
  { metric: '03', label: 'Controlled Execution', desc: 'Move from strategy to action while retaining ownership and approval over important activities.' },
  { metric: '04', label: 'Measurable Progress', desc: 'Understand performance through meaningful analysis and actionable insights.' },
  { metric: '05', label: 'Evidence-backed Governance', desc: 'Understand applicable regulatory requirements through official sources, cited provisions and traceable assessments.' },
  { metric: '06', label: 'Human-led Decisions', desc: 'Let AI assist with reasoning and execution while people retain control over consequential business decisions.' }
];

export const TalosBenefits: React.FC = () => {
  return (
    <section className="pwb-flex-grid-wrap talos-benefits-wrap" id="ilwyn-2-2-3-2" aria-labelledby="ispyh-2-2-2-3-2-3-2">
      <div className="pwb-flex-grid-wrap talos-benefits-inner" id="i1lwz-5-2-3-2">
        <div className="pwb-flex-grid-wrap talos-benefits-header talos-reveal" id="i1lwz-2-6-2-3-2">
          <h4 className="pw-user-text-style-47248e95-3515-4423-8189-0bbe15d8728f talos-eyebrow" id="ispyh-2-3-2-3-2-2-2-3-2-2-4-2">
            THE BRANDZY ADVANTAGE
          </h4>
          <h2 className="pw-user-text-style-9711fa5c-ea00-4752-8af0-945c28ef776e talos-section-headline" id="ispyh-2-2-2-3-2-3-2">
            Clarity across every stage of growth.
          </h2>
          <p className="pw-user-text-style-3045d4e5-cceb-462e-a2d3-aff6a744df83 talos-section-subtext" id="ispyh-2-3-5-2-3-3">
            Better decisions begin with better context. Brandzy helps businesses connect information, intelligence and execution without losing sight of what matters.
          </p>
        </div>

        <div className="pwb-flex-grid-wrap talos-benefits-stats-container" id="i1lwz-2-4-2-3-3-2">
          <div className="pw-block-style talos-stats-grid" id="iryxrh">
            {STATS_DATA.map((item, idx) => (
              <div key={idx} className={`pwb-flex-grid-wrap talos-stat-card talos-reveal talos-delay-${idx + 1}`}>
                <div className="pw-block-style talos-stat-metric-wrap">
                  <span className="pw-user-text-style-6ae56f11-b178-4dd1-8bf0-1f16cb6f2a2e talos-stat-metric">
                    {item.metric}
                  </span>
                </div>
                <div className="pw-block-style talos-stat-label-wrap">
                  <h4 className="pw-user-text-style-bdff28c9-02fe-4067-b8c1-3aa144c1200c talos-stat-label">
                    {item.label}
                  </h4>
                  <p className="pw-user-text-style-24b64575-cd02-447f-8652-42c6ba02cfec talos-stat-desc">
                    {item.desc}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};
