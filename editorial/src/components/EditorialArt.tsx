export type ArtVariant =
  | 'cover'
  | 'process'
  | 'about'
  | 'contact'
  | 'seo'
  | 'analytics'
  | 'content'
  | 'branding'
  | 'website'
  | 'social'
  | 'performance'
  | 'affiliate'
  | 'video'
  | 'email'
  | 'sem'
  | 'influencer'
  | 'journal-seo'
  | 'journal-brand'
  | 'journal-strategy'
  | 'work';

interface EditorialArtProps {
  variant: ArtVariant;
  className?: string;
  /** Responsive sizes hint for the browser. */
  sizes?: string;
  /** Above-the-fold artwork: eager load with high fetch priority. */
  priority?: boolean;
}

interface ArtImage {
  base: string;
  width: number;
  height: number;
  maxWidth: 1200 | 1248;
}

/**
 * Bespoke Brandzy editorial colour plates (original vector artwork).
 * Every service has its own plate; no plate is shared between services.
 * Modern browsers receive responsive WebP files; the SVG master is the
 * compact fallback. All artwork is decorative (alt="" and aria-hidden).
 */
const artImages: Record<Exclude<ArtVariant, 'work'>, ArtImage> = {
  cover: { base: '/editorial/art-cover', width: 880, height: 1184, maxWidth: 1200 },
  process: { base: '/editorial/art-process', width: 1248, height: 832, maxWidth: 1248 },
  about: { base: '/editorial/art-about', width: 1248, height: 832, maxWidth: 1248 },
  contact: { base: '/editorial/art-contact', width: 1248, height: 832, maxWidth: 1248 },
  seo: { base: '/editorial/art-seo', width: 1248, height: 832, maxWidth: 1248 },
  analytics: { base: '/editorial/art-analytics', width: 1248, height: 832, maxWidth: 1248 },
  content: { base: '/editorial/art-content', width: 1248, height: 832, maxWidth: 1248 },
  branding: { base: '/editorial/art-branding', width: 1248, height: 832, maxWidth: 1248 },
  website: { base: '/editorial/art-website', width: 1248, height: 832, maxWidth: 1248 },
  social: { base: '/editorial/art-social', width: 1248, height: 832, maxWidth: 1248 },
  performance: { base: '/editorial/art-performance', width: 1248, height: 832, maxWidth: 1248 },
  affiliate: { base: '/editorial/art-affiliate', width: 1248, height: 832, maxWidth: 1248 },
  video: { base: '/editorial/art-video', width: 1248, height: 832, maxWidth: 1248 },
  email: { base: '/editorial/art-email', width: 1248, height: 832, maxWidth: 1248 },
  sem: { base: '/editorial/art-sem', width: 1248, height: 832, maxWidth: 1248 },
  influencer: { base: '/editorial/art-influencer', width: 1248, height: 832, maxWidth: 1248 },
  'journal-seo': { base: '/editorial/art-journal-seo', width: 1248, height: 832, maxWidth: 1248 },
  'journal-brand': { base: '/editorial/art-journal-brand', width: 1248, height: 832, maxWidth: 1248 },
  'journal-strategy': { base: '/editorial/art-journal-strategy', width: 1248, height: 832, maxWidth: 1248 },
};

const DEFAULT_SIZES = '(max-width: 640px) 92vw, (max-width: 1100px) 70vw, 640px';

/**
 * The archive plate for the Our Work empty state. It deliberately represents
 * empty frames, not invented client work. The palette bars and outlines keep
 * it inside the Brandzy colour system.
 */
function WorkPlate() {
  return (
    <svg viewBox="0 0 800 600" preserveAspectRatio="xMidYMid slice" role="presentation" focusable="false">
      <rect width="800" height="600" fill="#050505" />
      <g stroke="#202020" strokeWidth="1">
        <path d="M100 0V600M200 0V600M300 0V600M400 0V600M500 0V600M600 0V600M700 0V600" />
        <path d="M0 100H800M0 200H800M0 300H800M0 400H800M0 500H800" />
      </g>
      <g fill="none" strokeWidth="1.5">
        <rect x="120" y="116" width="228" height="160" stroke="#0062F5" />
        <rect x="380" y="116" width="300" height="228" stroke="#009BF9" />
        <rect x="120" y="306" width="228" height="178" stroke="#2AB625" />
        <rect x="380" y="374" width="136" height="110" stroke="#FDC503" />
        <rect x="544" y="374" width="136" height="110" stroke="#FD7303" />
      </g>
      <g fill="none" stroke="#292929">
        <rect x="120" y="116" width="228" height="160" />
        <rect x="380" y="116" width="300" height="228" />
        <rect x="120" y="306" width="228" height="178" />
      </g>
      <g fill="none" stroke="#0062f5" strokeWidth="1.2">
        <path d="M120 116H212" />
        <path d="M120 484H348" />
        <circle cx="640" cy="180" r="132" opacity="0.45" />
        <circle cx="640" cy="180" r="92" opacity="0.34" />
        <circle cx="640" cy="180" r="52" opacity="0.25" />
        <path d="M680 116V244M560 306H768" opacity="0.18" />
      </g>
      <g>
        <rect x="120" y="116" width="44" height="4" fill="#0062F5" />
        <rect x="380" y="116" width="44" height="4" fill="#009BF9" />
        <rect x="120" y="306" width="44" height="4" fill="#2AB625" />
        <rect x="380" y="374" width="44" height="4" fill="#FDC503" />
        <rect x="544" y="374" width="44" height="4" fill="#FD7303" />
        <rect x="690" y="374" width="44" height="4" fill="#F92514" />
      </g>
      <g stroke="#737373">
        <path d="M148 164H292M148 184H246M148 204H270" opacity="0.6" />
        <path d="M410 166H630M410 188H570M410 210H610M410 232H536" opacity="0.5" />
      </g>
      <g>
        <rect x="120" y="560" width="24" height="5" fill="#0062F5" />
        <rect x="144" y="560" width="24" height="5" fill="#009BF9" />
        <rect x="168" y="560" width="24" height="5" fill="#2AB625" />
        <rect x="192" y="560" width="24" height="5" fill="#FDC503" />
        <rect x="216" y="560" width="24" height="5" fill="#FD7303" />
        <rect x="240" y="560" width="24" height="5" fill="#F92514" />
      </g>
    </svg>
  );
}

export function EditorialArt({
  variant,
  className = '',
  sizes = DEFAULT_SIZES,
  priority = false,
}: EditorialArtProps) {
  const image = variant === 'work' ? null : artImages[variant];

  return (
    <div className={`editorial-art editorial-art--${variant}${className ? ` ${className}` : ''}`} aria-hidden="true">
      {image ? (
        <picture>
          <source
            type="image/webp"
            srcSet={`${image.base}-480.webp 480w, ${image.base}-800.webp 800w, ${image.base}-${image.maxWidth}.webp ${image.maxWidth}w`}
            sizes={sizes}
          />
          <img
            src={`${image.base}.svg`}
            alt=""
            width={image.width}
            height={image.height}
            loading={priority ? 'eager' : 'lazy'}
            fetchPriority={priority ? 'high' : undefined}
            decoding="async"
          />
        </picture>
      ) : (
        <WorkPlate />
      )}
      <span className="editorial-art__grain" />
    </div>
  );
}
