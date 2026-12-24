export type ArtVariant =
  | 'cover'
  | 'process'
  | 'search'
  | 'brand'
  | 'web'
  | 'content'
  | 'journal'
  | 'work';

interface EditorialArtProps {
  variant: ArtVariant;
  className?: string;
}

const artImages: Record<
  Exclude<ArtVariant, 'work'>,
  { src: string; width: number; height: number }
> = {
  cover: { src: '/editorial/cover.jpg', width: 800, height: 1076 },
  process: { src: '/editorial/process.jpg', width: 1184, height: 880 },
  search: { src: '/editorial/search.jpg', width: 1184, height: 880 },
  brand: { src: '/editorial/brand.jpg', width: 1184, height: 880 },
  web: { src: '/editorial/web.jpg', width: 1184, height: 880 },
  content: { src: '/editorial/content.jpg', width: 1184, height: 880 },
  journal: { src: '/editorial/journal.jpg', width: 1184, height: 880 },
};

/**
 * The archive plate for the Our Work empty state. It deliberately represents
 * empty frames, not invented client work.
 */
function WorkPlate() {
  return (
    <svg viewBox="0 0 800 600" preserveAspectRatio="xMidYMid slice" role="presentation" focusable="false">
      <rect width="800" height="600" fill="#050505" />
      <g stroke="#202020" strokeWidth="1">
        <path d="M100 0V600M200 0V600M300 0V600M400 0V600M500 0V600M600 0V600M700 0V600" />
        <path d="M0 100H800M0 200H800M0 300H800M0 400H800M0 500H800" />
      </g>
      <g fill="none" stroke="#292929">
        <rect x="120" y="116" width="228" height="160" />
        <rect x="380" y="116" width="300" height="228" />
        <rect x="120" y="306" width="228" height="178" />
        <rect x="380" y="374" width="136" height="110" />
        <rect x="544" y="374" width="136" height="110" />
      </g>
      <g fill="none" stroke="#0062f5" strokeWidth="1.2">
        <path d="M120 116H212" />
        <path d="M120 484H348" />
        <circle cx="640" cy="180" r="132" opacity="0.45" />
        <circle cx="640" cy="180" r="92" opacity="0.34" />
        <circle cx="640" cy="180" r="52" opacity="0.25" />
        <path d="M680 116V244M560 306H768" opacity="0.18" />
      </g>
      <g fill="#0062f5">
        <rect x="120" y="116" width="44" height="4" />
        <rect x="380" y="116" width="44" height="4" opacity="0.7" />
        <rect x="120" y="306" width="44" height="4" opacity="0.5" />
      </g>
      <g stroke="#737373">
        <path d="M148 164H292M148 184H246M148 204H270" opacity="0.6" />
        <path d="M410 166H630M410 188H570M410 210H610M410 232H536" opacity="0.5" />
      </g>
    </svg>
  );
}

export function EditorialArt({ variant, className = '' }: EditorialArtProps) {
  const image = variant === 'work' ? null : artImages[variant];

  return (
    <div className={`editorial-art editorial-art--${variant}${className ? ` ${className}` : ''}`} aria-hidden="true">
      {image ? (
        <img
          src={image.src}
          alt=""
          width={image.width}
          height={image.height}
          loading="eager"
          decoding="async"
        />
      ) : (
        <WorkPlate />
      )}
      <span className="editorial-art__grain" />
    </div>
  );
}
