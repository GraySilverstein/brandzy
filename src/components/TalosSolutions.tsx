import React from 'react';

/**
 * Audience illustrations are inline SVG line art rather than bitmap assets so
 * all four cards share one stroke weight, palette and optical size on the dark
 * glass surface. The previous bitmaps were near-white artwork on white
 * canvases: they washed out against the card and the third card had none.
 */
const ILLUSTRATION_PROPS = {
  viewBox: '0 0 64 64',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  focusable: false as const,
};

const StorefrontIllustration = (
  <svg {...ILLUSTRATION_PROPS} className="talos-solution-illustration">
    <path d="M12 26h40v22a2 2 0 0 1-2 2H14a2 2 0 0 1-2-2V26Z" />
    <path d="M10 26l4-11h36l4 11" />
    <path d="M10 26a5.5 5.5 0 0 0 11 0 5.5 5.5 0 0 0 11 0 5.5 5.5 0 0 0 11 0 5.5 5.5 0 0 0 11 0" />
    <path d="M27 50V38h10v12" />
    <circle className="talos-solution-illustration__accent" cx="48" cy="18" r="1.8" />
  </svg>
);

const GrowthIllustration = (
  <svg {...ILLUSTRATION_PROPS} className="talos-solution-illustration">
    <path d="M12 50V14" />
    <path d="M12 50h40" />
    <path d="M18 42l10-11 8 6 13-19" />
    <path d="M42 18h7v7" />
    <circle className="talos-solution-illustration__accent" cx="28" cy="31" r="1.8" />
    <circle className="talos-solution-illustration__accent" cx="36" cy="37" r="1.8" />
  </svg>
);

const TeamIllustration = (
  <svg {...ILLUSTRATION_PROPS} className="talos-solution-illustration">
    <circle cx="32" cy="16" r="5.5" />
    <circle cx="16" cy="32" r="5" />
    <circle cx="48" cy="32" r="5" />
    <path d="M32 22v5M26 31h-4M42 31h-4" />
    <path d="M16 37v5a3 3 0 0 0 3 3h26a3 3 0 0 0 3-3v-5" />
    <circle className="talos-solution-illustration__accent" cx="32" cy="48" r="2" />
  </svg>
);

const CompassIllustration = (
  <svg {...ILLUSTRATION_PROPS} className="talos-solution-illustration">
    <circle cx="32" cy="32" r="19" />
    <circle cx="32" cy="32" r="2.4" className="talos-solution-illustration__accent" />
    <path d="M39 25l-4.5 10.5L24 40l4.5-10.5L39 25Z" />
    <path d="M32 13v3M32 48v3M13 32h3M48 32h3" />
  </svg>
);

const SOLUTIONS_DATA = [
  {
    illustration: StorefrontIllustration,
    title: 'Small Businesses',
    desc: 'Build with clarity from the beginning. Understand your business, organise your marketing and make decisions with better context.'
  },
  {
    illustration: GrowthIllustration,
    title: 'Growing Brands',
    desc: 'Turn growth into a more deliberate process. Understand customers, coordinate campaigns and discover opportunities to scale.'
  },
  {
    illustration: TeamIllustration,
    title: 'Marketing Teams',
    desc: 'Bring strategy, creative execution and performance measurement into a connected workflow.'
  },
  {
    illustration: CompassIllustration,
    title: 'Founders & Operators',
    desc: 'See beyond individual tasks and metrics. Build a clearer understanding of business priorities, opportunities and performance.'
  }
];

export const TalosSolutions: React.FC = () => {
  return (
    <section className="pwb-flex-grid-wrap talos-solutions-wrap" id="solutions-section" aria-labelledby="ispyh-2-2-2-3-2-4-2">
      <div className="pw-block-style talos-solutions-inner" id="ifyx0h">
        <div className="pwb-flex-grid-wrap talos-solutions-header talos-reveal" id="i1lwz-2-6-2-4">
          <h4 className="pw-user-text-style-47248e95-3515-4423-8189-0bbe15d8728f talos-eyebrow" id="ispyh-2-3-2-3-2-2-2-3-2-2-2">
            BUILT AROUND YOUR BUSINESS
          </h4>
          <div className="pwb-flex-grid-wrap" id="i1lwz-2-6-2-4-2">
            <h2 className="pw-user-text-style-9711fa5c-ea00-4752-8af0-945c28ef776e talos-section-headline" id="ispyh-2-2-2-3-2-4-2">
              Different businesses. Different ambitions. One intelligent platform.
            </h2>
            <p className="pw-user-text-style-3045d4e5-cceb-462e-a2d3-aff6a744df83 talos-section-subtext" id="ispyh-2-3-5-2-3-2">
              Whether you're building something new, expanding an established brand or managing a growing team, Brandzy helps you understand your business and make your next move with clarity.
            </p>
          </div>
        </div>

        <div className="pwb-flex-grid-wrap talos-solutions-grid" id="i1lwz-2-4-2-3-4">
          {SOLUTIONS_DATA.map((item, idx) => (
            <div key={idx} className={`pwb-flex-grid-wrap talos-solution-card talos-reveal talos-delay-${idx + 1}`}>
              <div className="pw-block-style talos-solution-card-media">{item.illustration}</div>
              <div className="pw-block-style talos-solution-card-body">
                <h3 className="pw-user-text-style-abab9931-4159-4d9f-b594-3693bb5f6ccd talos-solution-card-title">
                  {item.title}
                </h3>
                <p className="pw-user-text-style-3045d4e5-cceb-462e-a2d3-aff6a744df83 talos-solution-card-desc">
                  {item.desc}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
