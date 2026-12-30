/**
 * Original vector artwork for the interactive Brandzy ecosystem installation.
 * Eight distinct capability glyphs plus the layered stage backdrop.
 * All artwork uses the approved Brandzy palette and is decorative.
 */

import { memo, type ReactElement } from 'react';

const PALETTE = {
  blue: '#0062f5',
  cyan: '#009bf9',
  green: '#2ab625',
  yellow: '#fdc503',
  orange: '#fd7303',
  red: '#f92514',
  cream: '#f8f6ed',
  ink: '#111111',
};

const svgProps = {
  viewBox: '0 0 80 80',
  role: 'presentation',
  focusable: 'false',
  'aria-hidden': true,
} as const;

function StrategyGlyph() {
  return (
    <svg {...svgProps}>
      <rect x="9" y="14" width="46" height="56" rx="9" fill={PALETTE.cream} stroke={PALETTE.ink} strokeWidth="3" transform="rotate(-8 32 42)" />
      <rect x="21" y="9" width="46" height="56" rx="9" fill={PALETTE.blue} stroke={PALETTE.ink} strokeWidth="3" transform="rotate(5 44 37)" />
      <circle cx="46" cy="37" r="16" fill={PALETTE.cream} stroke={PALETTE.ink} strokeWidth="3" />
      <circle cx="46" cy="37" r="8" fill={PALETTE.red} stroke={PALETTE.ink} strokeWidth="2" />
      <path d="M46 37 L64 19" stroke={PALETTE.ink} strokeWidth="5" strokeLinecap="round" />
      <path d="M65 18 l-11 2 9 9 z" fill={PALETTE.yellow} stroke={PALETTE.ink} strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M15 22 q6 -9 14 -6" fill="none" stroke={PALETTE.ink} strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="12" cy="64" r="6" fill={PALETTE.orange} stroke={PALETTE.ink} strokeWidth="2.5" />
    </svg>
  );
}

function BrandingGlyph() {
  return (
    <svg {...svgProps}>
      <rect x="6" y="22" width="34" height="46" rx="7" fill={PALETTE.yellow} stroke={PALETTE.ink} strokeWidth="3" transform="rotate(-15 23 45)" />
      <rect x="22" y="14" width="34" height="48" rx="7" fill={PALETTE.blue} stroke={PALETTE.ink} strokeWidth="3" transform="rotate(-4 39 38)" />
      <rect x="38" y="17" width="34" height="46" rx="7" fill={PALETTE.orange} stroke={PALETTE.ink} strokeWidth="3" transform="rotate(9 55 40)" />
      <circle cx="54" cy="39" r="13" fill={PALETTE.cream} stroke={PALETTE.ink} strokeWidth="3" />
      <path
        d="M54 29 l3.2 6.6 7.2 1 -5.2 5.1 1.2 7.2 -6.4 -3.4 -6.4 3.4 1.2 -7.2 -5.2 -5.1 7.2 -1 z"
        fill={PALETTE.red}
        stroke={PALETTE.ink}
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path d="M10 70 q12 -9 25 0 q12 8 24 -2" fill="none" stroke={PALETTE.ink} strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function ContentGlyph() {
  return (
    <svg {...svgProps}>
      <rect x="10" y="12" width="42" height="54" rx="8" fill={PALETTE.cyan} stroke={PALETTE.ink} strokeWidth="3" transform="rotate(-7 31 39)" />
      <rect x="23" y="9" width="42" height="54" rx="8" fill={PALETTE.cream} stroke={PALETTE.ink} strokeWidth="3" transform="rotate(4 44 36)" />
      <path d="M32 24 H57 M32 33 H54 M32 42 H50" stroke={PALETTE.ink} strokeWidth="4" strokeLinecap="round" />
      <rect x="32" y="49" width="18" height="6" rx="3" fill={PALETTE.orange} />
      <path d="M49 64 L68 44 L74 50 L55 70 Z" fill={PALETTE.yellow} stroke={PALETTE.ink} strokeWidth="3" strokeLinejoin="round" />
      <path d="M55 70 L53 75 L58 73 Z" fill={PALETTE.ink} />
      <circle cx="15" cy="19" r="7" fill={PALETTE.red} stroke={PALETTE.ink} strokeWidth="2.5" />
    </svg>
  );
}

function WebGlyph() {
  return (
    <svg {...svgProps}>
      <rect x="8" y="15" width="64" height="50" rx="9" fill={PALETTE.cream} stroke={PALETTE.ink} strokeWidth="3" />
      <path d="M8 28 H72" stroke={PALETTE.ink} strokeWidth="3" />
      <circle cx="18" cy="21.5" r="3" fill={PALETTE.red} />
      <circle cx="27" cy="21.5" r="3" fill={PALETTE.yellow} />
      <circle cx="36" cy="21.5" r="3" fill={PALETTE.green} />
      <rect x="15" y="34" width="21" height="24" rx="4" fill={PALETTE.blue} stroke={PALETTE.ink} strokeWidth="2.5" />
      <circle cx="25.5" cy="46" r="5" fill={PALETTE.cream} />
      <rect x="41" y="34" width="25" height="8" rx="3" fill={PALETTE.cyan} stroke={PALETTE.ink} strokeWidth="2" />
      <rect x="41" y="47" width="16" height="6" rx="2" fill={PALETTE.orange} />
      <path d="M46 54 L64 61 L57 63 L54 70 Z" fill={PALETTE.ink} stroke={PALETTE.cream} strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

function SearchGlyph() {
  return (
    <svg {...svgProps}>
      <circle cx="34" cy="33" r="21" fill={PALETTE.yellow} stroke={PALETTE.ink} strokeWidth="3.5" />
      <circle cx="34" cy="33" r="12.5" fill={PALETTE.cream} stroke={PALETTE.ink} strokeWidth="3" />
      <circle cx="30" cy="29" r="2.4" fill={PALETTE.blue} />
      <circle cx="38" cy="29" r="2.4" fill={PALETTE.red} />
      <circle cx="30" cy="37" r="2.4" fill={PALETTE.green} />
      <circle cx="38" cy="37" r="2.4" fill={PALETTE.orange} />
      <path d="M49 48 L67 66" stroke={PALETTE.ink} strokeWidth="8" strokeLinecap="round" />
      <path d="M58 12 l6 6 M64 12 l-6 6" stroke={PALETTE.ink} strokeWidth="3" strokeLinecap="round" />
      <circle cx="66" cy="27" r="8" fill={PALETTE.red} stroke={PALETTE.ink} strokeWidth="2.5" />
      <circle cx="12" cy="62" r="5" fill={PALETTE.cyan} stroke={PALETTE.ink} strokeWidth="2.5" />
    </svg>
  );
}

function AnalyticsGlyph() {
  return (
    <svg {...svgProps}>
      <path d="M12 63 H69" stroke={PALETTE.ink} strokeWidth="3" strokeLinecap="round" strokeDasharray="2 6" />
      <rect x="14" y="44" width="14" height="20" rx="3" fill={PALETTE.blue} stroke={PALETTE.ink} strokeWidth="3" />
      <path d="M14 44 l7 -6 h14 l-7 6 z" fill={PALETTE.cream} stroke={PALETTE.ink} strokeWidth="2.5" strokeLinejoin="round" />
      <rect x="33" y="33" width="14" height="31" rx="3" fill={PALETTE.cyan} stroke={PALETTE.ink} strokeWidth="3" />
      <path d="M33 33 l7 -6 h14 l-7 6 z" fill={PALETTE.cream} stroke={PALETTE.ink} strokeWidth="2.5" strokeLinejoin="round" />
      <rect x="52" y="21" width="14" height="43" rx="3" fill={PALETTE.green} stroke={PALETTE.ink} strokeWidth="3" />
      <path d="M52 21 l7 -6 h14 l-7 6 z" fill={PALETTE.cream} stroke={PALETTE.ink} strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M16 34 L40 22 L59 10" fill="none" stroke={PALETTE.red} strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="59" cy="10" r="6" fill={PALETTE.yellow} stroke={PALETTE.ink} strokeWidth="2.5" />
    </svg>
  );
}

function PerformanceGlyph() {
  return (
    <svg {...svgProps}>
      <path d="M10 58 A 32 32 0 0 1 42 26" fill="none" stroke={PALETTE.blue} strokeWidth="9" strokeLinecap="round" />
      <path d="M42 26 A 32 32 0 0 1 70 58" fill="none" stroke={PALETTE.yellow} strokeWidth="9" strokeLinecap="round" />
      <path d="M18 46 A 24 24 0 0 1 33 36" fill="none" stroke={PALETTE.cream} strokeWidth="3" strokeLinecap="round" opacity="0.8" />
      <path d="M36 55 L57 34" stroke={PALETTE.ink} strokeWidth="6" strokeLinecap="round" />
      <circle cx="36" cy="55" r="9" fill={PALETTE.red} stroke={PALETTE.ink} strokeWidth="3" />
      <path d="M58 48 L47 62 L56 62 L51 75 L68 57 L58 57 Z" fill={PALETTE.orange} stroke={PALETTE.ink} strokeWidth="3" strokeLinejoin="round" />
      <path d="M8 24 l7 7 M15 24 l-7 7" stroke={PALETTE.ink} strokeWidth="3" strokeLinecap="round" />
      <circle cx="70" cy="22" r="5" fill={PALETTE.green} stroke={PALETTE.ink} strokeWidth="2.5" />
    </svg>
  );
}

function GrowthGlyph() {
  return (
    <svg {...svgProps}>
      <rect x="10" y="50" width="19" height="16" rx="3" fill={PALETTE.green} stroke={PALETTE.ink} strokeWidth="3" />
      <rect x="29" y="38" width="18" height="28" rx="3" fill={PALETTE.cyan} stroke={PALETTE.ink} strokeWidth="3" />
      <rect x="47" y="26" width="18" height="40" rx="3" fill={PALETTE.orange} stroke={PALETTE.ink} strokeWidth="3" />
      <rect x="65" y="14" width="10" height="52" rx="3" fill={PALETTE.blue} stroke={PALETTE.ink} strokeWidth="3" />
      <path d="M16 42 C 32 36, 46 26, 64 11" fill="none" stroke={PALETTE.red} strokeWidth="5" strokeLinecap="round" />
      <path d="M65 10 l-12 1 8 9 z" fill={PALETTE.red} stroke={PALETTE.ink} strokeWidth="2.5" strokeLinejoin="round" />
      <circle cx="66" cy="48" r="7" fill={PALETTE.yellow} stroke={PALETTE.ink} strokeWidth="2.5" />
    </svg>
  );
}

function BrandzyGlyph() {
  return (
    <svg {...svgProps}>
      <g strokeLinecap="round" strokeWidth="9">
        <path d="M40 40 L40 13" stroke={PALETTE.orange} />
        <path d="M40 40 L63 26" stroke={PALETTE.yellow} />
        <path d="M40 40 L63 54" stroke={PALETTE.green} />
        <path d="M40 40 L40 67" stroke={PALETTE.cyan} />
        <path d="M40 40 L17 54" stroke={PALETTE.red} />
        <path d="M40 40 L17 26" stroke={PALETTE.blue} />
      </g>
      <circle cx="40" cy="40" r="14" fill={PALETTE.cream} stroke={PALETTE.ink} strokeWidth="3" />
      <circle cx="40" cy="40" r="6" fill={PALETTE.ink} />
    </svg>
  );
}

const GLYPHS: Record<string, () => ReactElement> = {
  strategy: StrategyGlyph,
  branding: BrandingGlyph,
  content: ContentGlyph,
  web: WebGlyph,
  search: SearchGlyph,
  analytics: AnalyticsGlyph,
  performance: PerformanceGlyph,
  growth: GrowthGlyph,
  brandzy: BrandzyGlyph,
};

export const EcoGlyph = memo(function EcoGlyph({ id }: { id: string }) {
  const Glyph = GLYPHS[id] || BrandzyGlyph;
  return <Glyph />;
});

/**
 * Backdrop for the ecosystem stage: layered planes, halftone blocks, arcs,
 * stars and squiggles behind the connecting paths and capability modules.
 *
 * The grid and static marks keep their own SVG layers. Each drifting group
 * is an outer <svg> layer animated with a CSS transform, so the browser
 * composites the motion instead of repainting the patterned stage every frame.
 */
export const EcoStageDecor = memo(function EcoStageDecor() {
  return (
    <>
      <svg className="hm-eco__decor" viewBox="0 0 1000 680" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <pattern id="hm-eco-grid" width="44" height="44" patternUnits="userSpaceOnUse">
            <path d="M44 0 H0 V44" fill="none" stroke={PALETTE.blue} strokeWidth="1.4" opacity="0.25" />
          </pattern>
        </defs>
        <rect x="0" y="0" width="1000" height="680" fill="url(#hm-eco-grid)" />
      </svg>

      <svg
        className="hm-eco__float hm-eco__float--a"
        viewBox="0 0 1000 680"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <g>
          <rect x="322" y="138" width="356" height="404" rx="64" fill={PALETTE.blue} opacity="0.09" transform="rotate(-17 500 340)" />
          <rect x="366" y="190" width="268" height="300" rx="44" fill="none" stroke={PALETTE.yellow} strokeWidth="3" opacity="0.65" transform="rotate(11 500 340)" />
        </g>
      </svg>

      <svg
        className="hm-eco__float hm-eco__float--b"
        viewBox="0 0 1000 680"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <g>
          <path d="M-30 210 A 250 250 0 0 1 210 -40" fill="none" stroke={PALETTE.cyan} strokeWidth="22" opacity="0.35" />
          <path d="M-30 280 A 320 320 0 0 1 280 -40" fill="none" stroke={PALETTE.orange} strokeWidth="5" strokeDasharray="14 12" opacity="0.55" />
          <circle cx="58" cy="72" r="30" fill={PALETTE.yellow} opacity="0.85" />
          <circle cx="58" cy="72" r="13" fill="none" stroke={PALETTE.ink} strokeWidth="3" opacity="0.45" />
        </g>
        <g>
          <path d="M958 150 q44 60 0 120 q-44 60 0 120" fill="none" stroke={PALETTE.green} strokeWidth="7" strokeLinecap="round" opacity="0.55" />
          <path d="M20 360 q28 -32 56 0 q28 32 56 0" fill="none" stroke={PALETTE.red} strokeWidth="5" strokeLinecap="round" opacity="0.5" />
        </g>
      </svg>

      <svg
        className="hm-eco__float hm-eco__float--c"
        viewBox="0 0 1000 680"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <pattern id="hm-eco-dots-c" width="16" height="16" patternUnits="userSpaceOnUse">
            <circle cx="4" cy="4" r="2.6" fill={PALETTE.ink} opacity="0.55" />
          </pattern>
        </defs>
        <g>
          <rect x="836" y="512" width="150" height="150" rx="30" fill={PALETTE.orange} opacity="0.28" transform="rotate(16 911 587)" />
          <rect x="864" y="548" width="118" height="118" rx="22" fill="url(#hm-eco-dots-c)" transform="rotate(-8 923 607)" />
          <path d="M884 36 l18 38 42 6 -30 30 7 42 -37 -20 -38 20 7 -42 -30 -30 42 -6 z" fill={PALETTE.red} opacity="0.82" transform="rotate(12 890 92)" />
        </g>
      </svg>

      <svg className="hm-eco__decor hm-eco__decor--marks" viewBox="0 0 1000 680" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <pattern id="hm-eco-check" width="26" height="26" patternUnits="userSpaceOnUse">
            <rect width="13" height="13" fill={PALETTE.ink} />
            <rect x="13" y="13" width="13" height="13" fill={PALETTE.ink} />
          </pattern>
        </defs>
        <g opacity="0.5">
          <rect x="48" y="520" width="132" height="78" rx="18" fill="url(#hm-eco-check)" opacity="0.18" transform="rotate(-10 114 559)" />
          <path d="M72 520 q22 -22 44 0 q22 22 44 0 q22 -22 44 0" fill="none" stroke={PALETTE.blue} strokeWidth="6" strokeLinecap="round" />
          <path d="M744 142 q16 -18 32 0 q16 18 32 0" fill="none" stroke={PALETTE.red} strokeWidth="6" strokeLinecap="round" />
          <circle cx="790" cy="586" r="16" fill="none" stroke={PALETTE.ink} strokeWidth="3.5" />
          <circle cx="222" cy="86" r="10" fill={PALETTE.green} />
          <rect x="748" y="418" width="44" height="14" rx="7" fill={PALETTE.yellow} transform="rotate(-28 770 425)" />
        </g>
      </svg>
    </>
  );
});
