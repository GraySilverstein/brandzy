/**
 * Twelve original service stickers, one per Brandzy service. They sit over the
 * service artwork plate as a small layered print badge and animate on hover.
 */

const P = {
  blue: '#0062f5',
  cyan: '#009bf9',
  green: '#2ab625',
  yellow: '#fdc503',
  orange: '#fd7303',
  red: '#f92514',
  cream: '#f8f6ed',
  ink: '#111111',
};

const props = {
  viewBox: '0 0 64 64',
  role: 'presentation',
  focusable: 'false',
  'aria-hidden': true,
} as const;

function Glyph({ id }: { id: string }) {
  switch (id) {
    case 'seo':
      return (
        <svg {...props}>
          <circle cx="27" cy="27" r="17" fill={P.yellow} stroke={P.ink} strokeWidth="3" />
          <circle cx="27" cy="27" r="9" fill={P.cream} stroke={P.ink} strokeWidth="2.5" />
          <path d="M15 30 h5 v-6 h5 v-3" fill="none" stroke={P.blue} strokeWidth="3" strokeLinecap="round" />
          <path d="M39 39 L54 54" stroke={P.ink} strokeWidth="7" strokeLinecap="round" />
          <circle cx="49" cy="16" r="6" fill={P.red} stroke={P.ink} strokeWidth="2.5" />
        </svg>
      );
    case 'analytics-reporting':
      return (
        <svg {...props}>
          <path d="M12 52 H54" stroke={P.ink} strokeWidth="3" strokeLinecap="round" />
          <rect x="12" y="34" width="10" height="18" rx="2" fill={P.blue} stroke={P.ink} strokeWidth="2.5" />
          <rect x="27" y="26" width="10" height="26" rx="2" fill={P.cyan} stroke={P.ink} strokeWidth="2.5" />
          <rect x="42" y="16" width="10" height="36" rx="2" fill={P.green} stroke={P.ink} strokeWidth="2.5" />
          <circle cx="46" cy="17" r="11" fill={P.cream} stroke={P.ink} strokeWidth="2.5" />
          <path d="M46 17 V9 A 8 8 0 0 1 54 17 Z" fill={P.orange} stroke={P.ink} strokeWidth="2" />
          <path d="M14 22 L28 15 L40 18" fill="none" stroke={P.red} strokeWidth="3.5" strokeLinecap="round" />
          <circle cx="40" cy="18" r="4" fill={P.yellow} stroke={P.ink} strokeWidth="2" />
        </svg>
      );
    case 'content-marketing':
      return (
        <svg {...props}>
          <rect x="10" y="10" width="34" height="42" rx="5" fill={P.cyan} stroke={P.ink} strokeWidth="3" transform="rotate(-7 27 31)" />
          <rect x="18" y="12" width="34" height="42" rx="5" fill={P.cream} stroke={P.ink} strokeWidth="3" transform="rotate(4 35 33)" />
          <path d="M26 24 H45 M26 31 H42 M26 38 H38" stroke={P.ink} strokeWidth="3.2" strokeLinecap="round" />
          <path d="M40 48 L54 34 L59 39 L45 53 Z" fill={P.yellow} stroke={P.ink} strokeWidth="2.5" strokeLinejoin="round" />
          <path d="M45 53 L43 58 L48 56 Z" fill={P.ink} />
          <circle cx="14" cy="50" r="5" fill={P.red} stroke={P.ink} strokeWidth="2" />
        </svg>
      );
    case 'branding-creative-design':
      return (
        <svg {...props}>
          <rect x="8" y="20" width="26" height="34" rx="5" fill={P.yellow} stroke={P.ink} strokeWidth="2.5" transform="rotate(-14 21 37)" />
          <rect x="20" y="14" width="26" height="36" rx="5" fill={P.blue} stroke={P.ink} strokeWidth="2.5" transform="rotate(-3 33 32)" />
          <rect x="31" y="18" width="26" height="34" rx="5" fill={P.orange} stroke={P.ink} strokeWidth="2.5" transform="rotate(10 44 35)" />
          <circle cx="44" cy="34" r="10" fill={P.cream} stroke={P.ink} strokeWidth="2.5" />
          <path d="M44 26 l2.6 5.4 6 .9 -4.3 4.2 1 6 -5.3 -2.8 -5.3 2.8 1 -6 -4.3 -4.2 6 -.9 z" fill={P.red} stroke={P.ink} strokeWidth="1.8" strokeLinejoin="round" />
        </svg>
      );
    case 'website-design-development':
      return (
        <svg {...props}>
          <rect x="7" y="12" width="50" height="40" rx="6" fill={P.cream} stroke={P.ink} strokeWidth="3" />
          <path d="M7 22 H57" stroke={P.ink} strokeWidth="2.5" />
          <circle cx="15" cy="17" r="2.4" fill={P.red} />
          <circle cx="22" cy="17" r="2.4" fill={P.yellow} />
          <circle cx="29" cy="17" r="2.4" fill={P.green} />
          <rect x="13" y="27" width="18" height="19" rx="3" fill={P.blue} />
          <circle cx="22" cy="36.5" r="4.5" fill={P.cream} />
          <rect x="35" y="27" width="17" height="7" rx="2" fill={P.cyan} />
          <rect x="35" y="38" width="11" height="5" rx="2" fill={P.orange} />
          <path d="M35 46 L48 51 L43 53 L41 58 Z" fill={P.ink} stroke={P.cream} strokeWidth="1.5" strokeLinejoin="round" />
        </svg>
      );
    case 'social-media-marketing':
      return (
        <svg {...props}>
          <path d="M8 14 h30 a5 5 0 0 1 5 5 v14 a5 5 0 0 1 -5 5 h-16 l-8 8 v-8 h-6 a5 5 0 0 1 -5 -5 v-14 a5 5 0 0 1 5 -5 z" fill={P.cyan} stroke={P.ink} strokeWidth="3" strokeLinejoin="round" />
          <circle cx="17" cy="26" r="3" fill={P.cream} />
          <circle cx="26" cy="26" r="3" fill={P.yellow} />
          <circle cx="35" cy="26" r="3" fill={P.red} />
          <path d="M34 40 h18 a5 5 0 0 1 5 5 v10 a5 5 0 0 1 -5 5 h-4 v6 l-7 -6 h-7 a5 5 0 0 1 -5 -5 v-10 a5 5 0 0 1 5 -5 z" fill={P.cream} stroke={P.ink} strokeWidth="3" strokeLinejoin="round" />
          <path d="M39 52 c0 -4 4 -6 8 -3 c4 -3 8 -1 8 3 c0 4 -8 8 -8 8 c0 0 -8 -4 -8 -8 z" fill={P.red} stroke={P.ink} strokeWidth="2" />
        </svg>
      );
    case 'performance-marketing':
      return (
        <svg {...props}>
          <path d="M8 44 A 26 26 0 0 1 34 20" fill="none" stroke={P.blue} strokeWidth="8" strokeLinecap="round" />
          <path d="M34 20 A 26 26 0 0 1 56 44" fill="none" stroke={P.yellow} strokeWidth="8" strokeLinecap="round" />
          <path d="M28 43 L47 25" stroke={P.ink} strokeWidth="5" strokeLinecap="round" />
          <circle cx="28" cy="43" r="7" fill={P.red} stroke={P.ink} strokeWidth="2.5" />
          <path d="M46 38 L38 50 L45 50 L41 60 L55 46 L47 46 Z" fill={P.orange} stroke={P.ink} strokeWidth="2.5" strokeLinejoin="round" />
          <path d="M11 54 H20 M48 54 H57" stroke={P.ink} strokeWidth="3" strokeLinecap="round" />
        </svg>
      );
    case 'affiliate-marketing':
      return (
        <svg {...props}>
          <circle cx="17" cy="20" r="10" fill={P.green} stroke={P.ink} strokeWidth="3" />
          <circle cx="47" cy="20" r="10" fill={P.blue} stroke={P.ink} strokeWidth="3" />
          <circle cx="32" cy="46" r="11" fill={P.orange} stroke={P.ink} strokeWidth="3" />
          <path d="M25 27 L28 37 M39 27 L36 37" stroke={P.ink} strokeWidth="3" strokeLinecap="round" />
          <path d="M22 48 l-8 6 M42 48 l8 6" stroke={P.ink} strokeWidth="3" strokeLinecap="round" />
          <circle cx="12" cy="56" r="4.5" fill={P.yellow} stroke={P.ink} strokeWidth="2" />
          <circle cx="52" cy="56" r="4.5" fill={P.red} stroke={P.ink} strokeWidth="2" />
          <circle cx="17" cy="20" r="3.5" fill={P.cream} />
          <circle cx="47" cy="20" r="3.5" fill={P.cream} />
          <circle cx="32" cy="46" r="4" fill={P.cream} />
        </svg>
      );
    case 'video-marketing':
      return (
        <svg {...props}>
          <rect x="8" y="14" width="48" height="34" rx="6" fill={P.ink} stroke={P.ink} strokeWidth="3" />
          <path d="M28 23 L42 31 L28 39 Z" fill={P.yellow} />
          <path d="M8 22 L54 12 L56 20 L10 30 Z" fill={P.cream} stroke={P.ink} strokeWidth="2.5" strokeLinejoin="round" />
          <path d="M16 20 l4 8 M28 18 l4 8 M40 16 l4 8" stroke={P.red} strokeWidth="3" />
          <circle cx="50" cy="48" r="10" fill={P.red} stroke={P.ink} strokeWidth="3" />
          <circle cx="50" cy="48" r="4" fill={P.cream} />
        </svg>
      );
    case 'email-marketing':
      return (
        <svg {...props}>
          <rect x="8" y="20" width="42" height="30" rx="6" fill={P.cream} stroke={P.ink} strokeWidth="3" />
          <path d="M9 23 L29 37 L49 23" fill="none" stroke={P.ink} strokeWidth="3" strokeLinejoin="round" />
          <circle cx="46" cy="17" r="10" fill={P.blue} stroke={P.ink} strokeWidth="3" />
          <path d="M46 11 l2 4 4 .6 -3 3 .7 4 -3.7 -2 -3.8 2 .7 -4 -3 -3 4.2 -.6 z" fill={P.yellow} />
          <path d="M10 54 q10 -8 20 0 q10 8 20 0" fill="none" stroke={P.red} strokeWidth="3.5" strokeLinecap="round" />
        </svg>
      );
    case 'search-engine-marketing':
      return (
        <svg {...props}>
          <circle cx="28" cy="28" r="20" fill={P.cream} stroke={P.ink} strokeWidth="3" />
          <circle cx="28" cy="28" r="13" fill={P.red} />
          <circle cx="28" cy="28" r="7.5" fill={P.cream} />
          <circle cx="28" cy="28" r="3.5" fill={P.yellow} />
          <path d="M28 8 V13 M28 43 V48 M8 28 H13 M43 28 H48" stroke={P.ink} strokeWidth="3" strokeLinecap="round" />
          <path d="M45 45 L57 57" stroke={P.ink} strokeWidth="6" strokeLinecap="round" />
          <rect x="42" y="6" width="18" height="12" rx="4" fill={P.blue} stroke={P.ink} strokeWidth="2.5" />
          <path d="M48 12 H54" stroke={P.cream} strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      );
    case 'influencer-marketing':
      return (
        <svg {...props}>
          <path d="M12 26 h8 l18 -12 v32 l-18 -12 h-8 a4 4 0 0 1 -4 -4 v0 a4 4 0 0 1 4 -4 z" fill={P.red} stroke={P.ink} strokeWidth="3" strokeLinejoin="round" />
          <path d="M16 40 l4 12" stroke={P.ink} strokeWidth="4" strokeLinecap="round" />
          <path d="M44 22 q8 8 0 16 M50 16 q14 14 0 28" fill="none" stroke={P.blue} strokeWidth="3.5" strokeLinecap="round" />
          <path d="M38 10 l2.4 5 5.6 .8 -4 4 1 5.6 -5 -2.6 -5 2.6 1 -5.6 -4 -4 5.6 -.8 z" fill={P.yellow} stroke={P.ink} strokeWidth="2.2" strokeLinejoin="round" />
          <circle cx="16" cy="34" r="3" fill={P.cream} />
        </svg>
      );
    default:
      return (
        <svg {...props}>
          <circle cx="32" cy="32" r="18" fill={P.blue} stroke={P.ink} strokeWidth="3" />
          <circle cx="32" cy="32" r="7" fill={P.yellow} />
        </svg>
      );
  }
}

export function ServiceGlyph({ id }: { id: string }) {
  return <Glyph id={id} />;
}
