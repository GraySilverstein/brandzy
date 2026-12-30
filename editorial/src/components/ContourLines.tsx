import { useLayoutEffect, useRef } from 'react';
import { prefersReducedMotion } from '../lib/reveal';

interface ContourLinesProps {
  className?: string;
  /** Use the approved Brandzy palette across the contour paths. */
  prism?: boolean;
}

/**
 * Restrained contour lines used as a quiet editorial signature.
 * Purely decorative. By default colour is inherited from the surrounding
 * component; `prism` draws the paths in the approved brand palette.
 * Lines draw once when they enter the viewport. Without motion or with
 * reduced motion they are rendered fully visible.
 */
export function ContourLines({ className = '', prism = false }: ContourLinesProps) {
  const ref = useRef<SVGSVGElement>(null);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    if (prefersReducedMotion() || typeof window.IntersectionObserver === 'undefined') {
      return undefined;
    }

    let done = false;
    let observer: IntersectionObserver | null = null;
    let fallback = 0;

    const draw = () => {
      if (done) return;
      done = true;
      observer?.disconnect();
      window.clearTimeout(fallback);
      node.classList.add('is-drawn');
    };

    node.classList.add('contour-lines--draw');
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) draw();
      },
      { threshold: 0.12 },
    );
    observer.observe(node);
    fallback = window.setTimeout(draw, 2200);

    return () => {
      observer?.disconnect();
      window.clearTimeout(fallback);
      node.classList.remove('contour-lines--draw');
    };
  }, []);

  const paths = [
    { d: 'M-40 520 C 170 320 330 610 530 420 C 700 262 820 120 1240 250', opacity: 0.5, color: '#0062F5' },
    { d: 'M-40 556 C 180 356 335 646 545 456 C 720 297 850 165 1240 290', opacity: 0.36, color: '#009BF9' },
    { d: 'M-40 592 C 190 392 340 682 560 492 C 740 333 880 210 1240 330', opacity: 0.26, color: '#2AB625' },
    { d: 'M-40 628 C 200 428 345 718 575 528 C 760 369 910 255 1240 370', opacity: 0.18, color: '#FDC503' },
    { d: 'M-40 484 C 160 286 325 574 515 386 C 685 222 790 82 1240 212', opacity: 0.55, color: '#FD7303' },
    { d: 'M-40 650 C 210 446 350 738 585 548 C 775 390 925 280 1240 398', opacity: 0.42, color: '#F92514' },
  ];
  const palettePaths = prism
    ? [
        { d: 'M-40 470 C 150 270 320 560 505 372 C 675 208 780 68 1240 198', opacity: 0.62, color: '#0062F5' },
        { d: 'M-40 504 C 165 308 328 594 522 406 C 695 245 808 112 1240 238', opacity: 0.5, color: '#009BF9' },
        { d: 'M-40 538 C 180 338 335 626 540 438 C 715 280 840 150 1240 276', opacity: 0.4, color: '#2AB625' },
        { d: 'M-40 572 C 190 374 342 658 558 470 C 735 312 870 190 1240 312', opacity: 0.34, color: '#FDC503' },
        { d: 'M-40 606 C 200 408 348 690 572 504 C 755 346 900 228 1240 348', opacity: 0.42, color: '#FD7303' },
        { d: 'M-40 640 C 212 440 354 722 588 538 C 775 380 930 268 1240 386', opacity: 0.36, color: '#F92514' },
      ]
    : paths;

  return (
    <svg
      ref={ref}
      className={`contour-lines${prism ? ' contour-lines--prism' : ''}${className ? ` ${className}` : ''}`}
      viewBox="0 0 1200 640"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <g stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke">
        {palettePaths.map((path) => (
          <path
            key={path.d}
            d={path.d}
            opacity={path.opacity}
            pathLength="1"
            style={prism ? { stroke: path.color } : undefined}
          />
        ))}
      </g>
    </svg>
  );
}
